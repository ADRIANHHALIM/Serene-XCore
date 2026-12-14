export const RECAPTURE_TRIGGER_STATUSES = new Set(['STALE', 'MISSING', 'LEGACY']);

const NORMALIZED_SLICE_AXES = new Set(['axial', 'coronal', 'sagittal']);

export function normalizeRenderStatusCode(item) {
  return String(item?.render_status?.status || (item?.render_status?.ready ? 'READY' : 'MISSING'))
    .trim()
    .toUpperCase();
}

export function isItemNeedsRecapture(item) {
  if (!item) return false;
  if (item?.render_status?.ready === true) return false;
  const code = normalizeRenderStatusCode(item);
  return RECAPTURE_TRIGGER_STATUSES.has(code);
}

/**
 * Extracts slice axis & slice index from existing render metadata or annotations
 * so single-plane MPR items can be recaptured offscreen via `/stream/...`.
 */
export function resolveOffscreenSliceTarget(item, annotations = []) {
  const prevMeta = item?.report_renders?.annotated?.render_metadata
    || item?.report_renders?.clean?.render_metadata
    || null;
  if (String(prevMeta?.view_mode || '').toLowerCase() === 'quad') {
    return { quadView: true, axis: null, sliceIndex: null };
  }

  const metaAxis = String(prevMeta?.slice_axis || '').toLowerCase();
  const metaIndex = prevMeta?.slice_index;
  if (NORMALIZED_SLICE_AXES.has(metaAxis) && Number.isInteger(Number(metaIndex)) && Number(metaIndex) >= 0) {
    return { quadView: false, axis: metaAxis, sliceIndex: Number(metaIndex) };
  }

  for (const ann of annotations || []) {
    const annAxis = String(ann?.slice_axis || ann?.sliceAxis || ann?.metadata?.slice_axis || '').toLowerCase();
    const annIndex = ann?.slice_index ?? ann?.sliceIndex ?? ann?.metadata?.slice_index;
    if (NORMALIZED_SLICE_AXES.has(annAxis) && Number.isInteger(Number(annIndex)) && Number(annIndex) >= 0) {
      return { quadView: false, axis: annAxis, sliceIndex: Number(annIndex) };
    }
  }

  return { quadView: false, axis: null, sliceIndex: null };
}

/**
 * Classifies whether a case item can be recaptured automatically offscreen or
 * requires manual interactive viewport positioning (e.g. 3D volume camera or
 * Quad MPR / unpositioned slice).
 */
export function classifyRecaptureEligibility(item, annotations = []) {
  const statusCode = normalizeRenderStatusCode(item);
  if (statusCode === 'INVALID') {
    return {
      eligible: false,
      mode: 'manual',
      reason: 'Marker temuan belum tersambung ke anotasi aktif. Perbaiki tautan anotasi terlebih dahulu.',
    };
  }

  const sourceKey = String(item?.source_instance_key || '');
  if (sourceKey.startsWith('capture:') && sourceKey.length > 'capture:'.length) {
    return {
      eligible: true,
      mode: 'offscreen_capture',
      captureId: sourceKey.slice('capture:'.length),
      reason: '',
    };
  }

  const viewerType = String(item?.viewer_type || '2d').toLowerCase();
  if (viewerType === '2d') {
    return {
      eligible: true,
      mode: 'offscreen_2d',
      reason: '',
    };
  }

  if (viewerType === 'slice') {
    const sliceTarget = resolveOffscreenSliceTarget(item, annotations);
    if (sliceTarget.quadView) {
      return {
        eligible: false,
        mode: 'manual',
        reason: 'Snapshot Quad View MPR membutuhkan viewport interaktif. Buka di viewer untuk memperbarui.',
      };
    }
    if (sliceTarget.axis && sliceTarget.sliceIndex != null) {
      return {
        eligible: true,
        mode: 'offscreen_slice',
        axis: sliceTarget.axis,
        sliceIndex: sliceTarget.sliceIndex,
        reason: '',
      };
    }
    return {
      eligible: false,
      mode: 'manual',
      reason: 'Posisi irisan CBCT (plane & index) belum tersimpan. Buka di MPR Viewer untuk memilih irisan.',
    };
  }

  return {
    eligible: false,
    mode: 'manual',
    reason: 'Snapshot 3D membutuhkan sudut kamera aktif di 3D Viewer. Buka di viewer untuk memperbarui.',
  };
}

/**
 * Runs sequential, cancellable offscreen recapture over stale/missing/legacy items.
 * Never runs parallel GPU/canvas spikes, never aborts the whole queue when one
 * item requires manual viewer capture or encounters an error.
 */
export async function runStaleRecaptureQueue({
  items = [],
  captureItem,
  resolveAnnotations = null,
  signal = null,
  onProgress = null,
}) {
  const ordered = [...items]
    .filter((item) => isItemNeedsRecapture(item) || normalizeRenderStatusCode(item) === 'INVALID')
    .sort((a, b) => (Number(a?.display_order ?? 0) - Number(b?.display_order ?? 0)));

  const total = ordered.length;
  const succeeded = [];
  const skippedManual = [];
  const failed = [];
  const results = [];
  let cancelled = false;

  for (let index = 0; index < ordered.length; index += 1) {
    const item = ordered[index];

    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    onProgress?.({
      current: index + 1,
      total,
      item,
      stage: 'checking',
      succeededCount: succeeded.length,
      skippedCount: skippedManual.length,
      failedCount: failed.length,
    });

    let scopedAnnotations = [];
    if (typeof resolveAnnotations === 'function') {
      try {
        scopedAnnotations = await resolveAnnotations(item, signal) || [];
      } catch (err) {
        if (signal?.aborted || err?.name === 'AbortError') {
          cancelled = true;
          break;
        }
        const entry = {
          item,
          status: 'failed',
          error: err?.message || 'Gagal memuat anotasi item.',
        };
        failed.push(entry);
        results.push(entry);
        continue;
      }
    }

    if (signal?.aborted) {
      cancelled = true;
      break;
    }

    const eligibility = classifyRecaptureEligibility(item, scopedAnnotations);
    if (!eligibility.eligible) {
      const entry = {
        item,
        status: 'manual_required',
        reason: eligibility.reason,
      };
      skippedManual.push(entry);
      results.push(entry);
      onProgress?.({
        current: index + 1,
        total,
        item,
        stage: 'skipped_manual',
        reason: eligibility.reason,
        succeededCount: succeeded.length,
        skippedCount: skippedManual.length,
        failedCount: failed.length,
      });
      continue;
    }

    onProgress?.({
      current: index + 1,
      total,
      item,
      stage: 'capturing',
      succeededCount: succeeded.length,
      skippedCount: skippedManual.length,
      failedCount: failed.length,
    });

    try {
      await captureItem({ item, eligibility, annotations: scopedAnnotations, signal });
      const entry = { item, status: 'succeeded', mode: eligibility.mode };
      succeeded.push(entry);
      results.push(entry);
      onProgress?.({
        current: index + 1,
        total,
        item,
        stage: 'succeeded',
        succeededCount: succeeded.length,
        skippedCount: skippedManual.length,
        failedCount: failed.length,
      });
    } catch (err) {
      if (signal?.aborted || err?.name === 'AbortError') {
        cancelled = true;
        break;
      }
      const entry = {
        item,
        status: 'failed',
        error: err?.message || 'Gagal memperbarui gambar laporan.',
      };
      failed.push(entry);
      results.push(entry);
      onProgress?.({
        current: index + 1,
        total,
        item,
        stage: 'failed',
        error: entry.error,
        succeededCount: succeeded.length,
        skippedCount: skippedManual.length,
        failedCount: failed.length,
      });
    }
  }

  return {
    total,
    cancelled,
    succeeded,
    skippedManual,
    failed,
    results,
  };
}
