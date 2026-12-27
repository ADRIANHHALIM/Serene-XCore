import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import AppIcon from '../../components/AppIcon';
import { getAccessToken } from '../../utils/auth/tokenStorage';
import {
  createAnalysisCase,
  deleteAnalysisCase,
  generateAnalysisReport,
  getAnalysisCase,
  listAnalysisCases,
  listAnalysisItemAnnotations,
  listSeriesInstances,
  openAnalysisReport,
  preflightAnalysisReport,
  saveAnalysisRender,
  updateAnalysisCase,
} from './api';
import { caseItemLabel, computeSourceInstanceKey, RADIOGRAPH_TYPES, reportRenderStatusPresentation, resolveSeriesUid, resolveViewerTypeFromSource, SOURCE_KIND, suggestRadiographType } from './domain.mjs';
import { recaptureAnalysisCaseItemOffscreen } from './captureAnalysisCaseItem';
import {
  classifyRecaptureEligibility,
  isItemNeedsRecapture,
  runStaleRecaptureQueue,
} from './staleRecaptureQueue.mjs';
import { fetchAuthenticatedCaptureBlobUrl } from '../../pages/dentist-portal/x-core/utils/capturesApi';
import { useAuth } from '../../contexts/AuthContext';
import { isStudentUser } from '../../utils/clinicRoles';
import { formatGalleryStudy } from '../../pages/dentist-portal/x-core/components/scan3DGalleryState.mjs';
import {
  assignStudentSupervisor,
  createCaseShare,
  listCaseShares,
  listStudentSupervisors,
  listSupervisorDentists,
  resubmitStudentApproval,
  revokeCaseShare,
} from '../../pages/dentist-portal/x-core/utils/studentApprovalsApi';

const newId = () => globalThis.crypto?.randomUUID?.() || 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (character) => {
  const random = Math.floor(Math.random() * 16);
  return (character === 'x' ? random : ((random & 0x3) | 0x8)).toString(16);
});
const inputClass = 'w-full rounded-xl border border-primary bg-surface px-3 py-2 text-sm text-primary outline-none focus:border-accent theme-transition';

function normalizeOrders(items) {
  return items.map((item, index) => ({ ...item, display_order: index }));
}

function serializeCaseItems(items) {
  return normalizeOrders(items).map((item) => ({
    id: item.id,
    study_id: item.study_id,
    series_id: item.series_id,
    series_uid: item.series_uid,
    sop_instance_uid: item.sop_instance_uid || null,
    instance_number: item.instance_number != null ? Number(item.instance_number) : null,
    frame_index: item.frame_index != null ? Number(item.frame_index) : null,
    image_index: item.image_index != null ? Number(item.image_index) : null,
    source_instance_key: computeSourceInstanceKey(item),
    source_kind: item.source_kind || null,
    viewer_type: item.viewer_type,
    radiograph_type: item.radiograph_type,
    tooth_numbers: item.tooth_numbers || [],
    display_order: item.display_order,
    title: item.title || '',
    findings: item.findings || '',
    structured_findings: item.structured_findings || [],
  }));
}

function sourceOptions(studies) {
  return studies.flatMap((study) => {
    const series = study.series?.length ? study.series : [{ id: null, series_uid: study.selectedSeriesUid || study.id, description: study.description }];
    const patientLabel = study.patientName
      || study.patient?.name
      || study.patientIdDisplay
      || 'Tanpa pasien';
    const studyLabel = study.originalName || study.original_name || study.description || `Studi ${study.id}`;
    return series.map((entry) => ({
      key: `${study.id}:${resolveSeriesUid(entry)}`,
      study,
      series: entry,
      label: `${patientLabel} — ${studyLabel} / ${entry.series_description || entry.description || `Series ${entry.seriesNumber || entry.id || ''}`}`,
    }));
  });
}

function DerivedCaptureThumb({ sourceInstanceKey, alt }) {
  const [src, setSrc] = useState('');
  const captureId = String(sourceInstanceKey || '').startsWith('capture:')
    ? String(sourceInstanceKey).slice('capture:'.length)
    : '';
  useEffect(() => {
    if (!captureId) return undefined;
    let cancelled = false;
    let objUrl = '';
    const controller = new AbortController();
    fetchAuthenticatedCaptureBlobUrl(`/api/v1/x-core/captures/${captureId}/image`, controller.signal)
      .then((url) => {
        if (cancelled) { URL.revokeObjectURL(url); return; }
        objUrl = url;
        setSrc(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      controller.abort();
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [captureId]);
  if (!captureId || !src) return null;
  return (
    <div className="h-12 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-700 bg-black">
      <img src={src} alt={alt} className="h-full w-full object-cover" />
    </div>
  );
}

export default function AnalysisCaseWorkspace({ studies: initialStudies = [], studiesEndpoint, initialCaseId = null, onClose, onOpenItem }) {
  const { user } = useAuth();
  const isStudent = isStudentUser(user);
  const [studies, setStudies] = useState(initialStudies);
  const [cases, setCases] = useState([]);
  const [caseScopeFilter, setCaseScopeFilter] = useState('all'); // 'all' | 'mine' | 'shared'
  const [activeCase, setActiveCase] = useState(null);
  const [sharePanelOpen, setSharePanelOpen] = useState(false);
  const [caseShares, setCaseShares] = useState([]);
  const [registeredDentists, setRegisteredDentists] = useState([]);
  const [shareEmail, setShareEmail] = useState('');
  const [shareNote, setShareNote] = useState('');
  const [shareIncludeImplant, setShareIncludeImplant] = useState(true);
  const [shareIncludeReports, setShareIncludeReports] = useState(true);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState('');
  const [dpjpPanelOpen, setDpjpPanelOpen] = useState(false);
  const [dpjpSupervisorId, setDpjpSupervisorId] = useState('');
  const [dpjpNote, setDpjpNote] = useState('');
  const [dpjpBusy, setDpjpBusy] = useState(false);
  const [dpjpError, setDpjpError] = useState('');
  const [activeCaseApproval, setActiveCaseApproval] = useState(null);
  const isCaseOwner = !activeCase || user?.id == null || Number(activeCase.created_by) === Number(user.id);
  const [selectedSource, setSelectedSource] = useState('');
  const [selectedInstanceKey, setSelectedInstanceKey] = useState('');
  const [availableInstances, setAvailableInstances] = useState([]);
  const [loadingInstances, setLoadingInstances] = useState(false);
  const [newType, setNewType] = useState('OTHER');
  const [newTeeth, setNewTeeth] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [preflightIssues, setPreflightIssues] = useState([]);
  const [recapturing, setRecapturing] = useState(false);
  const [recaptureProgress, setRecaptureProgress] = useState(null);
  const [recaptureSummary, setRecaptureSummary] = useState(null);
  const [mobileCasesOpen, setMobileCasesOpen] = useState(false);
  const recaptureAbortRef = useRef(null);
  const sources = useMemo(() => sourceOptions(studies), [studies]);

  useEffect(() => () => {
    recaptureAbortRef.current?.abort();
  }, []);

  const refreshCases = useCallback(async () => setCases(await listAnalysisCases()), []);

  const loadActiveCaseShares = useCallback(async (caseId) => {
    if (!caseId) return;
    setShareError('');
    try {
      const [shares, dentists] = await Promise.all([
        listCaseShares(caseId),
        listSupervisorDentists().catch(() => []),
      ]);
      setCaseShares(shares || []);
      setRegisteredDentists(dentists || []);
    } catch (err) {
      setShareError(err?.response?.data?.message || err?.message || 'Gagal memuat daftar penerima share.');
    }
  }, []);

  const loadActiveCaseApproval = useCallback(async (caseId) => {
    if (!isStudent || !caseId) {
      setActiveCaseApproval(null);
      return;
    }
    try {
      const [assignments, dentists] = await Promise.all([
        listStudentSupervisors(),
        listSupervisorDentists().catch(() => []),
      ]);
      setRegisteredDentists(dentists || []);
      const match = (assignments || []).find((a) => String(a.analysisCaseId) === String(caseId)) || null;
      setActiveCaseApproval(match);
      if (match?.supervisorDentistId) {
        setDpjpSupervisorId(String(match.supervisorDentistId));
      }
    } catch {
      setActiveCaseApproval(null);
    }
  }, [isStudent]);

  useEffect(() => {
    setSharePanelOpen(false);
    setDpjpPanelOpen(false);
    setCaseShares([]);
    setShareEmail('');
    setShareNote('');
    setShareError('');
    setDpjpNote('');
    setDpjpError('');
    if (isStudent && activeCase?.id) {
      loadActiveCaseApproval(activeCase.id);
    } else {
      setActiveCaseApproval(null);
    }
  }, [activeCase?.id, isStudent, loadActiveCaseApproval]);

  const handleSubmitCaseToDpjp = async () => {
    if (!activeCase?.id || dpjpBusy) return;
    setDpjpBusy(true);
    setDpjpError('');
    try {
      if (activeCaseApproval?.status === 'revision_requested') {
        await resubmitStudentApproval(activeCaseApproval.id, {
          analysisCaseId: activeCase.id,
          note: dpjpNote.trim() || undefined,
        });
        setMessage('Revisi kasus berhasil dikirim ulang ke DPJP (Pending Review).');
      } else {
        if (!dpjpSupervisorId) {
          setDpjpError('Pilih Supervisor / DPJP terlebih dahulu.');
          setDpjpBusy(false);
          return;
        }
        const firstStudyId = activeCase.items?.[0]?.study_id ? Number(activeCase.items[0].study_id) : undefined;
        await assignStudentSupervisor({
          supervisorDentistId: Number(dpjpSupervisorId),
          patientId: Number(activeCase.patient_id),
          studyId: firstStudyId,
          analysisCaseId: activeCase.id,
          note: dpjpNote.trim() || undefined,
        });
        setMessage('Kasus berhasil dikirim ke DPJP (Pending Review).');
      }
      setDpjpNote('');
      await loadActiveCaseApproval(activeCase.id);
    } catch (err) {
      setDpjpError(err?.response?.data?.message || err?.response?.data?.error || err?.message || 'Gagal mengirim kasus ke DPJP.');
    } finally {
      setDpjpBusy(false);
    }
  };

  const handleShareCompleteCase = async () => {
    if (!activeCase?.id || !shareEmail.trim() || shareBusy) return;
    setShareBusy(true);
    setShareError('');
    try {
      await createCaseShare(activeCase.id, {
        email: shareEmail.trim(),
        includeImplantPlan: shareIncludeImplant,
        includeReports: shareIncludeReports,
        note: shareNote.trim() || undefined,
      });
      setShareEmail('');
      setShareNote('');
      await loadActiveCaseShares(activeCase.id);
      setMessage('Kasus lengkap (beserta studi, implant plan & laporan) berhasil dibagikan.');
    } catch (err) {
      setShareError(err?.response?.data?.message || err?.response?.data?.error || err?.message || 'Gagal membagikan kasus.');
    } finally {
      setShareBusy(false);
    }
  };

  const handleRevokeCaseShare = async (recipientDentistId) => {
    if (!activeCase?.id || shareBusy) return;
    setShareBusy(true);
    setShareError('');
    try {
      const result = await revokeCaseShare(activeCase.id, recipientDentistId);
      await loadActiveCaseShares(activeCase.id);
      const remainingParts = [];
      const directList = Array.isArray(result?.remainingDirectShares) ? result.remainingDirectShares : [];
      const otherCases = Array.isArray(result?.remainingOtherCaseTitles) ? result.remainingOtherCaseTitles : [];
      if (directList.length > 0) {
        remainingParts.push(
          `Akses berbagi studi langsung yang independen masih aktif untuk ${directList.length} studi (cabut terpisah di Galeri jika tidak diperlukan).`,
        );
      }
      if (otherCases.length > 0) {
        remainingParts.push(
          `Studi terkait masih dibagikan melalui kasus lain: ${otherCases.join(', ')}.`,
        );
      }
      const downloadNote = result?.downloadNotice
        || 'Pencabutan menghentikan akses berikutnya melalui aplikasi; salinan atau PDF yang sudah diunduh tidak dapat ditarik dari perangkat penerima.';
      setMessage([
        'Akses kasus untuk dokter penerima berhasil dicabut.',
        ...remainingParts,
        downloadNote,
      ].join(' '));
    } catch (err) {
      setShareError(err?.response?.data?.message || err?.message || 'Gagal mencabut akses kasus.');
    } finally {
      setShareBusy(false);
    }
  };

  const handleUpdateCaseSharePermissions = async (share, patch) => {
    if (!activeCase?.id || shareBusy) return;
    setShareBusy(true);
    setShareError('');
    try {
      await createCaseShare(activeCase.id, {
        recipientDentistId: share.recipientDentistId,
        includeImplantPlan: patch.includeImplantPlan ?? share.includeImplantPlan,
        includeReports: patch.includeReports ?? share.includeReports,
        note: share.note || undefined,
      });
      await loadActiveCaseShares(activeCase.id);
      setMessage(`Izin resource untuk ${share.recipientName} berhasil diperbarui.`);
    } catch (err) {
      setShareError(err?.response?.data?.message || err?.response?.data?.error || err?.message || 'Gagal memperbarui izin resource.');
    } finally {
      setShareBusy(false);
    }
  };
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      listAnalysisCases(),
      initialStudies.length ? Promise.resolve(initialStudies) : fetch(studiesEndpoint || '/api/v1/x-core/studies', {
        headers: { Authorization: `Bearer ${getAccessToken()}` },
      }).then((response) => response.ok ? response.json() : []),
    ]).then(([caseRows, studyRows]) => {
      if (cancelled) return;
      setCases(caseRows);
      setStudies(studyRows);
    }).catch((error) => setMessage(error.message)).finally(() => !cancelled && setLoading(false));
    return () => { cancelled = true; };
  }, [initialStudies, studiesEndpoint]);

  useEffect(() => {
    if (!initialCaseId) return;
    loadCase(initialCaseId);
  }, [initialCaseId]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadCase = async (id) => {
    recaptureAbortRef.current?.abort();
    setRecaptureSummary(null);
    setRecaptureProgress(null);
    setPreflightIssues([]);
    setLoading(true); setMessage('');
    try { setActiveCase(await getAnalysisCase(id)); } catch (error) { setMessage(error.message); }
    finally { setLoading(false); }
  };

  const source = sources.find((option) => option.key === selectedSource);

  useEffect(() => {
    if (!source) {
      setAvailableInstances([]);
      setSelectedInstanceKey('');
      return;
    }
    setNewType(suggestRadiographType({ ...source.study, ...source.series }));
    setLoadingInstances(true);
    listSeriesInstances(source.study.id, resolveSeriesUid(source.series))
      .then((instances) => {
        setAvailableInstances(instances);
        if (instances.length > 0) {
          setSelectedInstanceKey(instances[0].source_instance_key);
        } else {
          setSelectedInstanceKey('');
        }
      })
      .catch(() => setAvailableInstances([]))
      .finally(() => setLoadingInstances(false));
  }, [selectedSource, source]);

  const buildItem = (selectedSourceObj, instanceObj = null) => {
    const seriesUid = resolveSeriesUid(selectedSourceObj.series);
    const sopInstanceUid = instanceObj?.sop_instance_uid || selectedSourceObj.series.sop_instance_uid || null;
    const instanceNumber = instanceObj?.instance_number ?? selectedSourceObj.series.instance_number ?? null;
    const frameIndex = instanceObj?.frame_index ?? null;
    const imageIndex = instanceObj?.image_index ?? 0;
    const sourceInstanceKey = instanceObj?.source_instance_key || computeSourceInstanceKey({
      series_uid: seriesUid,
      sop_instance_uid: sopInstanceUid,
      frame_index: frameIndex,
      image_index: imageIndex,
    });

    return {
      id: newId(),
      study_id: Number(selectedSourceObj.study.id),
      series_id: Number.isSafeInteger(Number(selectedSourceObj.series.id)) && Number(selectedSourceObj.series.id) > 0 ? Number(selectedSourceObj.series.id) : null,
      series_uid: seriesUid,
      sop_instance_uid: sopInstanceUid,
      instance_number: instanceNumber,
      frame_index: frameIndex,
      image_index: imageIndex,
      source_instance_key: sourceInstanceKey,
      source_kind: instanceObj?.source_kind || selectedSourceObj.series?.source_kind || null,
      viewer_type: resolveViewerTypeFromSource(selectedSourceObj.series, instanceObj?.source_kind || null),
      radiograph_type: newType,
      tooth_numbers: newTeeth.split(/[ ,]+/).map((value) => value.trim()).filter(Boolean),
      display_order: activeCase?.items?.length || 0,
      title: '', findings: '', structured_findings: [],
    };
  };

  const selectedInstance = availableInstances.find((inst) => inst.source_instance_key === selectedInstanceKey) || availableInstances[0] || null;

  const createCase = async () => {
    if (!source) return setMessage('Pilih citra pertama.');
    const patientId = source.study.patientId || source.study.patient_id;
    if (!patientId) return setMessage('Studi harus terhubung ke pasien sebelum dibuat menjadi kasus.');
    if (newType === 'PERIAPICAL' && !newTeeth.trim()) return setMessage('Nomor gigi wajib untuk periapikal.');
    setSaving(true); setMessage('');
    try {
      const itemToCreate = buildItem(source, selectedInstance);
      const created = await createAnalysisCase({
        patient_id: Number(patientId), title: `Analisis X-Core — ${source.study.patient?.name || source.study.patientName || 'Pasien'}`,
        clinical_data: {}, conclusion: '', items: [itemToCreate],
      });
      setActiveCase(created); await refreshCases(); setSelectedSource(''); setNewTeeth('');
    } catch (error) { setMessage(error.message); } finally { setSaving(false); }
  };

  const addItem = () => {
    if (!source) return setMessage('Pilih citra yang akan ditambahkan.');
    const patientId = source.study.patientId || source.study.patient_id;
    if (String(patientId || '') !== String(activeCase.patient_id)) return setMessage('Citra harus berasal dari pasien yang sama.');
    if (newType === 'PERIAPICAL' && !newTeeth.trim()) return setMessage('Nomor gigi wajib untuk periapikal.');
    const itemToAdd = buildItem(source, selectedInstance);
    if (activeCase.items.some((candidate) => computeSourceInstanceKey(candidate) === itemToAdd.source_instance_key)) {
      return setMessage('Gambaran instance citra ini sudah ada di dalam kasus.');
    }
    setActiveCase((current) => ({ ...current, items: [...current.items, itemToAdd] }));
    setSelectedSource(''); setNewTeeth(''); setMessage('Citra ditambahkan. Tekan Simpan untuk mempersistensikan perubahan.');
  };

  const patchItem = (id, patch) => setActiveCase((current) => ({
    ...current, items: current.items.map((item) => item.id === id ? { ...item, ...patch } : item),
  }));

  const moveItem = (index, direction) => setActiveCase((current) => {
    const next = [...current.items];
    const target = index + direction;
    if (target < 0 || target >= next.length) return current;
    [next[index], next[target]] = [next[target], next[index]];
    return { ...current, items: normalizeOrders(next) };
  });

  const save = async () => {
    setSaving(true); setMessage('');
    try {
      const saved = await updateAnalysisCase(activeCase.id, {
        title: activeCase.title, clinical_data: activeCase.clinical_data, conclusion: activeCase.conclusion,
        items: serializeCaseItems(activeCase.items),
      });
      setActiveCase(saved); await refreshCases(); setMessage('Kasus tersimpan di backend.');
    } catch (error) { setMessage(error.message); } finally { setSaving(false); }
  };

  const openItem = async (item) => {
    if (!isCaseOwner) {
      let targetStudy = studies.find((study) => String(study.id) === String(item.study_id)) || null;
      if (!targetStudy) {
        try {
          const endpoint = studiesEndpoint || '/api/v1/x-core/studies';
          const res = await fetch(`${endpoint}/${item.study_id}`, {
            headers: { Authorization: `Bearer ${getAccessToken()}` },
          });
          if (res.ok) {
            const payload = await res.json();
            if (String(payload?.study?.id) === String(item.study_id)) {
              targetStudy = formatGalleryStudy(payload.study);
            }
          }
        } catch {
          // Handled below if study is unavailable
        }
      }
      if (!targetStudy) {
        setMessage('Studi citra tidak ditemukan atau belum dapat diakses dalam mode Read-Only.');
        return;
      }
      onOpenItem(activeCase, item, targetStudy, { readOnly: true });
      return;
    }

    setSaving(true); setMessage('Menyimpan analisis sebelum membuka viewer…');
    try {
      const saved = await updateAnalysisCase(activeCase.id, {
        title: activeCase.title,
        clinical_data: activeCase.clinical_data,
        conclusion: activeCase.conclusion,
        items: serializeCaseItems(activeCase.items),
      });
      setActiveCase(saved);
      const savedItem = saved.items.find((candidate) => candidate.id === item.id);
      onOpenItem(saved, savedItem, studies.find((study) => String(study.id) === String(savedItem.study_id)), { readOnly: false });
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSaving(false);
    }
  };

  const staleItems = useMemo(
    () => (activeCase?.items || []).filter((item) => isItemNeedsRecapture(item)),
    [activeCase?.items]
  );

  const runRecaptureForItems = async (targetItems) => {
    if (!activeCase || !targetItems.length || recapturing) return;

    recaptureAbortRef.current?.abort();
    const controller = new AbortController();
    recaptureAbortRef.current = controller;
    setRecapturing(true);
    setRecaptureSummary(null);
    setMessage('');

    try {
      // Persist any pending finding/title edits before generating canonical renders
      const savedCase = await updateAnalysisCase(activeCase.id, {
        title: activeCase.title,
        clinical_data: activeCase.clinical_data,
        conclusion: activeCase.conclusion,
        items: serializeCaseItems(activeCase.items),
      });
      setActiveCase(savedCase);

      const targetIds = new Set(targetItems.map((it) => it.id));
      const latestTargets = (savedCase.items || []).filter((it) => targetIds.has(it.id));

      const summary = await runStaleRecaptureQueue({
        items: latestTargets,
        signal: controller.signal,
        resolveAnnotations: async (item) => listAnalysisItemAnnotations(item),
        onProgress: (progress) => setRecaptureProgress(progress),
        captureItem: async ({ item, eligibility, annotations, signal }) => {
          const study = studies.find((candidate) => String(candidate.id) === String(item.study_id)) || null;
          await recaptureAnalysisCaseItemOffscreen({
            item,
            study,
            eligibility,
            annotations,
            signal,
            saveRender: (renders) => saveAnalysisRender(savedCase.id, item.id, renders),
          });
        },
      });

      const refreshedCase = await getAnalysisCase(savedCase.id);
      setActiveCase(refreshedCase);
      const preflight = await preflightAnalysisReport(savedCase.id).catch(() => null);
      if (preflight) {
        setPreflightIssues(preflight.issues || []);
      }

      setRecaptureSummary(summary);
      if (summary.cancelled) {
        setMessage(`Pembaruan dibatalkan (${summary.succeeded.length} dari ${summary.total} citra sempat diperbarui).`);
      } else if (summary.skippedManual.length === 0 && summary.failed.length === 0) {
        setMessage(`Semua ${summary.succeeded.length} citra berhasil diperbarui. Kasus siap dibuatkan PDF.`);
      } else {
        setMessage(
          `Selesai: ${summary.succeeded.length} diperbarui, ${summary.skippedManual.length} perlu viewer manual, ${summary.failed.length} gagal.`
        );
      }
    } catch (error) {
      if (error?.name !== 'AbortError') {
        setMessage(error.message || 'Gagal memperbarui capture kasus.');
      }
    } finally {
      if (recaptureAbortRef.current === controller) {
        recaptureAbortRef.current = null;
      }
      setRecapturing(false);
      setRecaptureProgress(null);
    }
  };

  const cancelRecapture = () => {
    recaptureAbortRef.current?.abort();
  };

  const generate = async () => {
    setSaving(true); setMessage('');
    try {
      const saved = await updateAnalysisCase(activeCase.id, {
        title: activeCase.title, clinical_data: activeCase.clinical_data, conclusion: activeCase.conclusion,
        items: serializeCaseItems(activeCase.items),
      });
      setActiveCase(saved);
      const preflight = await preflightAnalysisReport(activeCase.id);
      setPreflightIssues(preflight.issues || []);
      if (!preflight.ready) {
        setMessage(`PDF belum dapat dibuat. ${preflight.issues.length} citra perlu diperbarui.`);
        return;
      }
      const report = await generateAnalysisReport(activeCase.id, 'DRAFT');
      setActiveCase(await getAnalysisCase(activeCase.id));
      setMessage(`PDF versi ${report.version} berhasil dibuat dan disimpan.`);
    } catch (error) { setMessage(error.message); } finally { setSaving(false); }
  };

  const deleteActiveCase = async () => {
    if (!window.confirm('Apakah Anda yakin ingin menghapus kasus analisis ini beserta seluruh dokumen PDF yang tersimpan?')) {
      return;
    }
    setSaving(true);
    setMessage('Menghapus kasus...');
    try {
      await deleteAnalysisCase(activeCase.id);
      setActiveCase(null);
      await refreshCases();
      setMessage('Kasus analisis berhasil dihapus.');
    } catch (error) {
      setMessage(error.message);
    } finally {
      setSaving(false);
    }
  };

  const compatibleSources = sources.filter((entry) => !activeCase || String(entry.study.patientId || entry.study.patient_id || '') === String(activeCase.patient_id));
  const sharedCaseCount = useMemo(
    () => cases.filter((entry) => user?.id != null && Number(entry.created_by) !== Number(user.id)).length,
    [cases, user?.id]
  );
  const ownedCaseCount = useMemo(
    () => cases.filter((entry) => user?.id == null || Number(entry.created_by) === Number(user.id)).length,
    [cases, user?.id]
  );
  const visibleCases = useMemo(() => cases.filter((entry) => {
    const isSharedEntry = user?.id != null && Number(entry.created_by) !== Number(user.id);
    if (caseScopeFilter === 'shared') return isSharedEntry;
    if (caseScopeFilter === 'mine') return !isSharedEntry;
    return true;
  }), [cases, caseScopeFilter, user?.id]);

  return (
    <div className="dark fixed inset-0 z-[200] flex flex-col md:flex-row bg-background text-primary backdrop-blur theme-transition overflow-hidden">
      {/* Mobile Header Bar (< md) */}
      <div className="md:hidden flex items-center justify-between gap-2 border-b border-primary bg-surface-elevated px-4 py-3 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setMobileCasesOpen((prev) => !prev)}
            aria-expanded={mobileCasesOpen}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-primary bg-surface px-3 text-xs font-semibold text-primary"
          >
            <AppIcon name={mobileCasesOpen ? 'X' : 'PanelLeft'} size={15} />
            <span>Kasus ({cases.length})</span>
          </button>
          <span className="text-sm font-semibold text-primary truncate">Analysis Cases</span>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => { setActiveCase(null); setMobileCasesOpen(false); }}
            className="inline-flex min-h-[40px] items-center gap-1 rounded-xl bg-accent px-3 text-xs font-semibold text-accent-text"
          >
            <AppIcon name="Plus" size={14} />
            <span>Baru</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup Analysis Cases"
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-primary bg-surface text-muted hover:text-primary"
          >
            <AppIcon name="X" size={18} />
          </button>
        </div>
      </div>

      <aside className={`${mobileCasesOpen ? 'flex' : 'hidden'} md:flex md:sticky md:top-0 md:h-screen p-3 md:p-4 w-full md:w-80 max-h-[55vh] md:max-h-none shrink-0 flex-col theme-transition border-b md:border-b-0 border-primary`}>
        <div className="h-full flex flex-col rounded-2xl md:rounded-3xl bg-surface-elevated border border-primary shadow-theme-lg overflow-hidden">
          <div className="p-4 border-b border-primary theme-transition">
            <div className="mb-4 hidden md:flex items-center justify-between">
              <div>
                <h2 className="font-semibold text-primary">Analysis Cases</h2>
                <p className="text-xs text-muted mt-0.5">Paket analisis multi-citra</p>
              </div>
              <button onClick={onClose} className="rounded-lg p-2 text-muted hover:text-primary hover:bg-accent-light transition-all duration-200"><AppIcon name="X" size={18} /></button>
            </div>
            <button
              onClick={() => { setActiveCase(null); setMobileCasesOpen(false); }}
              className="w-full min-h-[42px] rounded-lg bg-accent px-3 py-2.5 text-sm font-semibold text-accent-text hover:bg-accent-hover transition-all duration-200 flex items-center justify-center gap-2"
            >
              <AppIcon name="Plus" size={16} />
              Kasus baru
            </button>
            {!isStudent && (
              <div className="mt-3 grid grid-cols-3 gap-1 rounded-xl border border-primary bg-surface p-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => setCaseScopeFilter('all')}
                  className={`rounded-lg py-1 font-semibold transition ${caseScopeFilter === 'all' ? 'bg-accent text-accent-text' : 'text-muted hover:text-primary'}`}
                >
                  Semua ({cases.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCaseScopeFilter('mine')}
                  className={`rounded-lg py-1 font-semibold transition ${caseScopeFilter === 'mine' ? 'bg-accent text-accent-text' : 'text-muted hover:text-primary'}`}
                >
                  Saya ({ownedCaseCount})
                </button>
                <button
                  type="button"
                  onClick={() => setCaseScopeFilter('shared')}
                  className={`rounded-lg py-1 font-semibold transition ${caseScopeFilter === 'shared' ? 'bg-sky-600 text-white' : 'text-muted hover:text-primary'}`}
                >
                  Shared ({sharedCaseCount})
                </button>
              </div>
            )}
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-1.5">
            {loading && visibleCases.length === 0 && (
              <div className="space-y-2 dentist-skeleton" aria-hidden="true">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="rounded-lg border border-primary bg-surface p-3 space-y-2">
                    <div className="h-3.5 w-3/4 rounded animate-pulse" />
                    <div className="h-2.5 w-1/2 rounded animate-pulse" />
                    <div className="flex gap-2 pt-0.5">
                      <div className="h-2.5 w-12 rounded animate-pulse" />
                      <div className="h-2.5 w-12 rounded animate-pulse" />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {visibleCases.length === 0 && !loading && (
              <div className="text-center py-10 text-muted text-xs">
                {caseScopeFilter === 'shared' ? 'Belum ada kasus yang dibagikan kepada Anda.' : 'Belum ada kasus analisis.'}
              </div>
            )}
            {visibleCases.map((entry) => {
              const isSharedEntry = user?.id != null && Number(entry.created_by) !== Number(user.id);
              return (
              <button
                key={entry.id}
                onClick={() => { loadCase(entry.id); setMobileCasesOpen(false); }}
                className={`w-full rounded-lg border p-3 text-left transition-all duration-200 ${activeCase?.id === entry.id
                  ? 'border-accent bg-accent-light'
                  : 'border-primary bg-surface hover:bg-surface-hover hover:border-secondary'
                  }`}
              >
                <div className="flex items-start justify-between gap-2 mb-1">
                  <div className="truncate text-sm font-medium leading-tight text-primary">{entry.title}</div>
                  <div className="flex items-center gap-1 shrink-0">
                    {isSharedEntry && (
                      <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-sky-300">
                        Shared
                      </span>
                    )}
                    <CaseStatusBadge status={entry.status} mini />
                  </div>
                </div>
                <div className="flex items-center gap-1 text-xs text-muted mt-1">
                  <AppIcon name="User" size={11} className="shrink-0" />
                  <span className="truncate">{entry.patient_name}</span>
                </div>
                {isSharedEntry && entry.creator_name && (
                  <div className="flex items-center gap-1 text-[11px] text-sky-300/90 mt-0.5">
                    <AppIcon name="Share2" size={10} className="shrink-0" />
                    <span className="truncate">Dari: {entry.creator_name}</span>
                  </div>
                )}
                <div className="flex items-center gap-3 text-xs text-muted mt-1">
                  <span className="flex items-center gap-1"><AppIcon name="Image" size={11} />{entry.item_count} citra</span>
                  <span className="flex items-center gap-1"><AppIcon name="FileText" size={11} />{entry.report_count} PDF</span>
                </div>
                {isSharedEntry && (entry.shared_include_implant_plan !== undefined || entry.shared_include_reports !== undefined) && (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {entry.shared_include_implant_plan !== null && entry.shared_include_implant_plan !== undefined && (
                      <span className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${entry.shared_include_implant_plan ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-700/60 text-slate-400'}`}>
                        Implant: {entry.shared_include_implant_plan ? 'Ya' : 'Tidak'}
                      </span>
                    )}
                    {entry.shared_include_reports !== null && entry.shared_include_reports !== undefined && (
                      <span className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${entry.shared_include_reports ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-700/60 text-slate-400'}`}>
                        PDF: {entry.shared_include_reports ? 'Ya' : 'Tidak'}
                      </span>
                    )}
                  </div>
                )}
              </button>
              );
            })}
          </div>
        </div>
      </aside>

      <main className="min-w-0 flex-1 overflow-y-auto p-4 md:p-6">
        {loading ? (
          <div className="mx-auto max-w-6xl space-y-5 dentist-skeleton" role="status" aria-live="polite" aria-busy="true">
            <div className="flex items-center gap-2.5 text-xs font-medium text-secondary">
              <AppIcon name="Loader2" className="animate-spin text-accent" size={16} />
              <span>Memuat kasus analisis dan temuan klinis…</span>
            </div>
            <div className="rounded-2xl border border-primary bg-surface-elevated p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-2.5 flex-1 min-w-[200px]">
                  <div className="h-6 w-64 max-w-full rounded-lg animate-pulse" />
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-w-lg pt-1">
                    <div className="h-3.5 w-40 rounded animate-pulse" />
                    <div className="h-3.5 w-36 rounded animate-pulse" />
                  </div>
                </div>
                <div className="flex gap-2">
                  <div className="h-9 w-28 rounded-lg animate-pulse" />
                  <div className="h-9 w-24 rounded-lg animate-pulse" />
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {[0, 1].map((idx) => (
                <div key={idx} className="rounded-2xl border border-primary bg-surface-elevated p-5 space-y-3">
                  <div className="aspect-video w-full rounded-xl animate-pulse" />
                  <div className="h-4 w-44 rounded animate-pulse" />
                  <div className="h-3 w-full rounded animate-pulse" />
                </div>
              ))}
            </div>
          </div>
        ) : !activeCase ? (
          <div className="flex flex-col items-center justify-center min-h-[60vh]">
            <div className="w-full max-w-2xl rounded-2xl border border-primary bg-surface-elevated p-7 shadow-theme-lg theme-transition">
              <div className="flex items-center gap-3 mb-4">
                <div className="p-2.5 bg-accent-light rounded-xl border border-accent">
                  <AppIcon name="Files" size={22} className="text-accent" />
                </div>
                <div>
                  <h3 className="text-lg font-semibold text-primary">Buat kasus analisis</h3>
                  <p className="text-xs text-muted mt-0.5">Pilih radiografi pertama. Citra berikutnya harus milik pasien yang sama.</p>
                </div>
              </div>
              <div className="border-t border-primary pt-5">
                <SourceFields
                  sources={sources}
                  selectedSource={selectedSource}
                  setSelectedSource={setSelectedSource}
                  availableInstances={availableInstances}
                  selectedInstanceKey={selectedInstanceKey}
                  setSelectedInstanceKey={setSelectedInstanceKey}
                  loadingInstances={loadingInstances}
                  type={newType}
                  setType={setNewType}
                  teeth={newTeeth}
                  setTeeth={setNewTeeth}
                />
                <button
                  disabled={saving}
                  onClick={createCase}
                  className="mt-5 rounded-lg bg-accent px-5 py-2.5 text-sm font-semibold text-accent-text hover:bg-accent-hover transition-all duration-200 disabled:opacity-50 flex items-center gap-2"
                >
                  <AppIcon name="Plus" size={16} />
                  Buat kasus
                </button>
                {message && <p className="mt-4 text-sm text-warning">{message}</p>}
              </div>
            </div>
          </div>
        ) : (
          <div className="mx-auto max-w-6xl space-y-5">
            <div className="rounded-2xl border border-primary bg-surface-elevated p-5 theme-transition">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap mb-1">
                    <h3 className="text-xl font-semibold truncate text-primary">{activeCase.title}</h3>
                    <CaseStatusBadge status={activeCase.status} />
                    {!isCaseOwner && (
                      <span className="rounded-full border border-sky-500/40 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
                        Shared With Me (Read-Only)
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 mt-2">
                    <div className="flex items-center gap-1.5 text-xs text-muted">
                      <AppIcon name="User" size={12} className="text-muted shrink-0" />
                      <span className="font-medium text-secondary">Pasien:</span>
                      <span className="truncate">{activeCase.patient?.name || '—'}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-muted">
                      <AppIcon name="Stethoscope" size={12} className="text-muted shrink-0" />
                      <span className="font-medium text-secondary">Dokter:</span>
                      <span className="truncate">{activeCase.creator?.name || '—'}</span>
                    </div>
                    {activeCase.facility_name && (
                      <div className="flex items-center gap-1.5 text-xs text-muted sm:col-span-2">
                        <AppIcon name="Building2" size={12} className="text-muted shrink-0" />
                        <span className="font-medium text-secondary">Fasilitas:</span>
                        <span className="truncate">{activeCase.facility_name}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-1.5 text-xs text-muted">
                      <AppIcon name="Clock" size={12} className="shrink-0" />
                      <span>Diperbarui: {new Date(activeCase.updated_at).toLocaleString('id-ID')}</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs text-muted">
                      <AppIcon name="Image" size={12} className="shrink-0" />
                      <span>{activeCase.items.length} citra • {activeCase.reports?.length || 0} PDF</span>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 shrink-0">
                  {isCaseOwner && isStudent && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = !dpjpPanelOpen;
                        setDpjpPanelOpen(next);
                        if (next && activeCase?.id) loadActiveCaseApproval(activeCase.id);
                      }}
                      disabled={saving || recapturing}
                      className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-sm font-semibold text-sky-200 hover:bg-sky-500/25 transition-all duration-200 disabled:opacity-50 flex items-center gap-2"
                    >
                      <AppIcon name="Send" size={15} />
                      {activeCaseApproval?.status === 'revision_requested'
                        ? 'Resubmit to DPJP'
                        : activeCaseApproval?.status
                          ? `DPJP: ${activeCaseApproval.status}`
                          : 'Submit to DPJP'}
                    </button>
                  )}
                  {isCaseOwner && !isStudent && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = !sharePanelOpen;
                        setSharePanelOpen(next);
                        if (next && activeCase?.id) loadActiveCaseShares(activeCase.id);
                      }}
                      disabled={saving || recapturing}
                      className="rounded-lg border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-sm font-semibold text-sky-200 hover:bg-sky-500/25 transition-all duration-200 disabled:opacity-50 flex items-center gap-2"
                    >
                      <AppIcon name="Share2" size={15} />
                      Share Complete Case
                    </button>
                  )}
                  {isCaseOwner && (
                    <button
                      onClick={deleteActiveCase}
                      disabled={saving || recapturing}
                      className="rounded-lg border border-red-500/30 px-4 py-2 text-sm font-semibold text-red-400 hover:bg-red-500/10 transition-all duration-200 disabled:opacity-50 flex items-center gap-2"
                    >
                      <AppIcon name="Trash2" size={15} />
                      Hapus
                    </button>
                  )}
                  {isCaseOwner && (
                    <button
                      onClick={save}
                      disabled={saving || recapturing}
                      className="rounded-lg border border-primary px-4 py-2 text-sm font-semibold text-primary hover:bg-accent-light hover:text-primary transition-all duration-200 disabled:opacity-50 flex items-center gap-2"
                    >
                      <AppIcon name="Save" size={15} />
                      Simpan
                    </button>
                  )}
                  {isCaseOwner && staleItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => runRecaptureForItems(staleItems)}
                      disabled={saving || recapturing}
                      className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-500/25 transition-all duration-200 disabled:opacity-50 flex items-center gap-2"
                      title="Render ulang otomatis semua citra STALE / belum siap secara berurutan"
                    >
                      <AppIcon name={recapturing ? 'Loader2' : 'RefreshCw'} size={15} className={recapturing ? 'animate-spin' : ''} />
                      <span>Refresh All Stale Captures ({staleItems.length})</span>
                    </button>
                  )}
                  {isCaseOwner && (
                    <button
                      onClick={generate}
                      disabled={saving || recapturing || !activeCase.items.length}
                      className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-accent-text hover:bg-accent-hover transition-all duration-200 disabled:opacity-50 flex items-center gap-2"
                    >
                      <AppIcon name="FileText" size={15} />
                      Buat Laporan PDF
                    </button>
                  )}
                </div>
              </div>
            </div>

            {!isCaseOwner && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sky-500/35 bg-sky-500/10 px-4 py-3 text-xs text-sky-200">
                <div className="flex items-center gap-2">
                  <AppIcon name="Lock" size={15} className="shrink-0 text-sky-300" />
                  <span>
                    Mode <strong>Read-Only (Shared With Me)</strong> — Dibagikan oleh <strong>{activeCase.creator?.name || 'Dokter Radiologi'}</strong>. Anda dapat meninjau citra 2D/3D, Implant Plan, Nerve Tracing, serta membaca laporan PDF tanpa mengubah kasus asli.
                  </span>
                </div>
              </div>
            )}

            {dpjpPanelOpen && isCaseOwner && isStudent && (
              <div className="rounded-2xl border border-sky-500/35 bg-surface-elevated p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-primary">Submit Analysis Case ke Supervisor / DPJP</h4>
                    <p className="text-xs text-secondary">
                      Kirim kasus analisis beserta citra, anotasi, dan planning Anda ke DPJP untuk review (status: Pending Review).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDpjpPanelOpen(false)}
                    className="rounded-lg p-1.5 text-muted hover:bg-primary/10"
                  >
                    <AppIcon name="X" size={16} />
                  </button>
                </div>

                {activeCaseApproval && (
                  <div className="rounded-xl border border-primary bg-surface px-3.5 py-2.5 text-xs space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-primary">
                        DPJP: {activeCaseApproval.supervisorName} ({activeCaseApproval.supervisorEmail})
                      </span>
                      <span className="rounded border border-sky-500/40 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold uppercase text-sky-300">
                        {activeCaseApproval.status} · v{activeCaseApproval.submissionVersion || 1}
                      </span>
                    </div>
                    {activeCaseApproval.note && (
                      <div className="text-secondary">Catatan terakhir: “{activeCaseApproval.note}”</div>
                    )}
                  </div>
                )}

                {(!activeCaseApproval || activeCaseApproval.status === 'revision_requested') ? (
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                    {!activeCaseApproval && (
                      <select
                        value={dpjpSupervisorId}
                        onChange={(e) => setDpjpSupervisorId(e.target.value)}
                        className={`${inputClass} md:col-span-5`}
                      >
                        <option value="">Pilih Supervisor / DPJP…</option>
                        {registeredDentists.map((doc) => (
                          <option key={doc.id} value={String(doc.id)}>
                            {doc.fullName}{doc.specialization ? ` — ${doc.specialization}` : ''}
                          </option>
                        ))}
                      </select>
                    )}
                    <input
                      type="text"
                      value={dpjpNote}
                      onChange={(e) => setDpjpNote(e.target.value)}
                      placeholder={activeCaseApproval?.status === 'revision_requested'
                        ? 'Catatan perbaikan revisi untuk DPJP…'
                        : 'Catatan pengajuan untuk DPJP (opsional)'}
                      className={`${inputClass} ${activeCaseApproval ? 'md:col-span-9' : 'md:col-span-5'}`}
                    />
                    <button
                      type="button"
                      disabled={dpjpBusy || (!activeCaseApproval && !dpjpSupervisorId)}
                      onClick={handleSubmitCaseToDpjp}
                      className="md:col-span-2 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
                    >
                      {dpjpBusy ? 'Mengirim…' : activeCaseApproval?.status === 'revision_requested' ? 'Resubmit' : 'Submit Case'}
                    </button>
                  </div>
                ) : (
                  <div className="text-xs text-secondary">
                    {activeCaseApproval.status === 'pending'
                      ? 'Kasus sedang menunggu review DPJP (Pending Review). Pantau progres di menu My Submissions.'
                      : 'Final Decision Locked — keputusan DPJP sudah final dan tersimpan di riwayat.'}
                  </div>
                )}

                {dpjpError && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                    {dpjpError}
                  </div>
                )}
              </div>
            )}

            {sharePanelOpen && isCaseOwner && !isStudent && (
              <div className="rounded-2xl border border-sky-500/35 bg-surface-elevated p-5 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-primary">Share Complete Clinical Case</h4>
                    <p className="text-xs text-secondary">
                      Pilih dokter penerima, atur izin resource (Implant Plan, Nerve Tracing &amp; Laporan PDF), lalu bagikan secara Read-Only.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSharePanelOpen(false)}
                    className="rounded-lg p-1.5 text-muted hover:bg-primary/10"
                  >
                    <AppIcon name="X" size={16} />
                  </button>
                </div>

                {registeredDentists.length > 0 && (
                  <div>
                    <label className="block text-[11px] font-semibold uppercase tracking-wide text-secondary mb-1">
                      Pilih Dokter Penerima
                    </label>
                    <select
                      value={registeredDentists.some((d) => d.email === shareEmail) ? shareEmail : ''}
                      onChange={(e) => {
                        if (e.target.value) setShareEmail(e.target.value);
                      }}
                      className={inputClass}
                    >
                      <option value="">-- Pilih dokter gigi terdaftar (atau ketik email di bawah) --</option>
                      {registeredDentists.map((doc) => (
                        <option key={doc.id} value={doc.email}>
                          {doc.fullName}{doc.specialization ? ` — ${doc.specialization}` : ''} ({doc.email})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                  <input
                    type="email"
                    value={shareEmail}
                    onChange={(e) => setShareEmail(e.target.value)}
                    placeholder="Email dokter penerima (mis. dentist2@xcore.local)"
                    className={`${inputClass} md:col-span-5`}
                  />
                  <input
                    type="text"
                    value={shareNote}
                    onChange={(e) => setShareNote(e.target.value)}
                    placeholder="Catatan klinis (opsional)"
                    className={`${inputClass} md:col-span-5`}
                  />
                  <button
                    type="button"
                    disabled={shareBusy || !shareEmail.trim()}
                    onClick={handleShareCompleteCase}
                    className="md:col-span-2 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
                  >
                    {shareBusy ? 'Membagikan…' : 'Bagikan'}
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-4 text-xs text-secondary">
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-primary bg-surface px-2 py-1 text-[11px] text-primary">
                    <AppIcon name="Check" size={12} className="text-emerald-400" />
                    Citra 2D/3D &amp; Anotasi (Read-Only)
                  </span>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shareIncludeImplant}
                      onChange={(e) => setShareIncludeImplant(e.target.checked)}
                    />
                    Sertakan Implant Plan &amp; Nerve Tracing
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={shareIncludeReports}
                      onChange={(e) => setShareIncludeReports(e.target.checked)}
                    />
                    Sertakan Laporan PDF
                  </label>
                </div>

                <p className="rounded-lg border border-primary/20 bg-surface px-3 py-2 text-[11px] leading-relaxed text-secondary">
                  Penerima menerima akses baca pada kasus ini sesuai izin yang dipilih. Mencabut berbagi kasus menghentikan akses aplikasi berikutnya namun tidak membatalkan berbagi studi langsung yang dibuat terpisah, serta tidak dapat menarik PDF atau salinan yang sudah diunduh ke perangkat penerima.
                </p>

                {shareError && (
                  <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                    {shareError}
                  </div>
                )}

                <div className="space-y-2 border-t border-primary/20 pt-3">
                  <div className="text-xs font-semibold uppercase tracking-wide text-secondary">
                    Dokter Penerima Aktif ({caseShares.length})
                  </div>
                  {caseShares.length === 0 ? (
                    <div className="text-xs text-muted">Belum ada dokter penerima aktif untuk kasus ini.</div>
                  ) : (
                    caseShares.map((s) => (
                      <div key={s.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary bg-surface px-3 py-2 text-xs">
                        <div className="space-y-1">
                          <div className="font-semibold text-primary">{s.recipientName}</div>
                          <div className="text-[11px] text-secondary">
                            {s.recipientEmail}{s.note ? ` · “${s.note}”` : ''}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            <button
                              type="button"
                              disabled={shareBusy}
                              onClick={() => handleUpdateCaseSharePermissions(s, { includeImplantPlan: !s.includeImplantPlan })}
                              title="Klik untuk ubah izin Implant Plan & Nerve Tracing"
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border transition disabled:opacity-50 ${s.includeImplantPlan ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25' : 'border-slate-600 bg-slate-700/60 text-slate-300 hover:bg-slate-700'}`}
                            >
                              Implant &amp; Nerve: {s.includeImplantPlan ? 'Ya' : 'Tidak'}
                            </button>
                            <button
                              type="button"
                              disabled={shareBusy}
                              onClick={() => handleUpdateCaseSharePermissions(s, { includeReports: !s.includeReports })}
                              title="Klik untuk ubah izin Laporan PDF"
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold border transition disabled:opacity-50 ${s.includeReports ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25' : 'border-slate-600 bg-slate-700/60 text-slate-300 hover:bg-slate-700'}`}
                            >
                              Laporan PDF: {s.includeReports ? 'Ya' : 'Tidak'}
                            </button>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={shareBusy}
                          onClick={() => handleRevokeCaseShare(s.recipientDentistId)}
                          className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20 disabled:opacity-40"
                        >
                          Revoke
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {recapturing && recaptureProgress && (
              <div className="rounded-xl border border-cyan-500/35 bg-cyan-500/10 p-4 text-xs text-cyan-100">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 font-semibold">
                    <AppIcon name="Loader2" size={15} className="animate-spin text-cyan-300" />
                    <span>
                      Refreshing capture {recaptureProgress.current} of {recaptureProgress.total}
                      {recaptureProgress.item ? ` — ${caseItemLabel(recaptureProgress.item, activeCase.items)}` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={cancelRecapture}
                    className="rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25"
                  >
                    Batalkan
                  </button>
                </div>
                <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full rounded-full bg-cyan-400 transition-all duration-200"
                    style={{ width: `${Math.round((recaptureProgress.current / Math.max(recaptureProgress.total, 1)) * 100)}%` }}
                  />
                </div>
              </div>
            )}

            {recaptureSummary && (recaptureSummary.skippedManual.length > 0 || recaptureSummary.failed.length > 0) && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-100 space-y-2">
                <div className="font-semibold text-amber-200">Ringkasan pembaruan capture</div>
                {recaptureSummary.skippedManual.map((entry) => (
                  <div key={`manual-${entry.item.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/20 bg-slate-950/60 px-3 py-2">
                    <div>
                      <span className="font-semibold text-white">{caseItemLabel(entry.item, activeCase.items)}: </span>
                      <span className="text-amber-200/90">{entry.reason}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openItem(entry.item)}
                      disabled={saving || recapturing}
                      className="rounded-lg bg-cyan-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-cyan-500 disabled:opacity-50"
                    >
                      Open in Viewer to Recapture
                    </button>
                  </div>
                ))}
                {recaptureSummary.failed.map((entry) => (
                  <div key={`fail-${entry.item.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/25 bg-rose-950/40 px-3 py-2 text-rose-200">
                    <div>
                      <span className="font-semibold text-white">{caseItemLabel(entry.item, activeCase.items)}: </span>
                      <span>{entry.error}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => openItem(entry.item)}
                      disabled={saving || recapturing}
                      className="rounded-lg border border-rose-400/40 px-2.5 py-1 text-[11px] font-semibold text-rose-100 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      Open in Viewer to Recapture
                    </button>
                  </div>
                ))}
              </div>
            )}

            {message && <div className="mt-4 rounded-xl border border-accent bg-accent-light p-3 text-xs text-accent">{message}</div>}
            {preflightIssues.length > 0 && (
              <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-semibold">Batu sandungan laporan PDF ({preflightIssues.length} item)</div>
                  {staleItems.length > 0 && (
                    <button
                      type="button"
                      onClick={() => runRecaptureForItems(staleItems)}
                      disabled={saving || recapturing}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
                    >
                      <AppIcon name="RefreshCw" size={12} />
                      Refresh All Stale Captures ({staleItems.length})
                    </button>
                  )}
                </div>
                <ul className="mt-1.5 list-disc pl-4 space-y-0.5">
                  {preflightIssues.map((issue) => (
                    <li key={issue.item_id}>{issue.message}</li>
                  ))}
                </ul>
              </div>
            )}

            <section className="grid gap-4 rounded-2xl border border-primary bg-surface-elevated p-5 md:grid-cols-2 theme-transition">
              <label className="text-xs text-muted">Judul kasus<input disabled={!isCaseOwner} className={`${inputClass} mt-1 disabled:opacity-75`} value={activeCase.title} onChange={(e) => setActiveCase({ ...activeCase, title: e.target.value })} /></label>
              <label className="text-xs text-muted">Keluhan utama<input disabled={!isCaseOwner} className={`${inputClass} mt-1 disabled:opacity-75`} value={activeCase.clinical_data?.chief_complaint || ''} onChange={(e) => setActiveCase({ ...activeCase, clinical_data: { ...activeCase.clinical_data, chief_complaint: e.target.value } })} /></label>
              <label className="text-xs text-muted md:col-span-2">Indikasi klinis<textarea disabled={!isCaseOwner} rows={2} className={`${inputClass} mt-1 disabled:opacity-75`} value={activeCase.clinical_data?.clinical_indication || ''} onChange={(e) => setActiveCase({ ...activeCase, clinical_data: { ...activeCase.clinical_data, clinical_indication: e.target.value } })} /></label>
              <label className="text-xs text-muted md:col-span-2">Data klinis / riwayat<textarea disabled={!isCaseOwner} rows={3} className={`${inputClass} mt-1 disabled:opacity-75`} value={activeCase.clinical_data?.clinical_notes || ''} onChange={(e) => setActiveCase({ ...activeCase, clinical_data: { ...activeCase.clinical_data, clinical_notes: e.target.value } })} /></label>
              <label className="text-xs text-muted md:col-span-2">Kesimpulan<textarea disabled={!isCaseOwner} rows={3} className={`${inputClass} mt-1 disabled:opacity-75`} value={activeCase.conclusion || ''} onChange={(e) => setActiveCase({ ...activeCase, conclusion: e.target.value })} /></label>
            </section>

            <section className="space-y-4">
              {activeCase.items.map((item, index) => (
                <article key={item.id} className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <DerivedCaptureThumb sourceInstanceKey={item.source_instance_key} alt={caseItemLabel(item, activeCase.items)} />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-cyan-700 text-xs font-bold text-white">{index + 1}</span>
                          <h4 className="text-base font-semibold text-slate-100">{caseItemLabel(item, activeCase.items)}</h4>
                          <span className="rounded-md bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300">{item.viewer_type === 'slice' ? 'Irisan CBCT' : '2D Radiografi'}</span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-400">
                          <span className="truncate max-w-[200px]" title={item.study_name}>{item.study_name}</span>
                          {item.study_date && (
                            <span className="flex items-center gap-1">
                              <AppIcon name="Calendar" size={11} />
                              {new Date(item.study_date).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })}
                            </span>
                          )}
                          <span className="text-slate-500 font-mono text-[10px] truncate max-w-[160px]" title={computeSourceInstanceKey(item)}>
                            {computeSourceInstanceKey(item)}
                          </span>
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <RenderStatusBadge status={item.render_status} />
                      {isCaseOwner && isItemNeedsRecapture(item) && classifyRecaptureEligibility(item).eligible && (
                        <button
                          type="button"
                          onClick={() => runRecaptureForItems([item])}
                          disabled={saving || recapturing}
                          title="Quick-refresh capture citra ini tanpa membuka viewer"
                          className="rounded-lg border border-amber-500/35 bg-amber-500/15 p-1.5 text-amber-200 hover:bg-amber-500/25 disabled:opacity-40 transition-colors"
                        >
                          <AppIcon name="RefreshCw" size={14} className={recapturing && recaptureProgress?.item?.id === item.id ? 'animate-spin' : ''} />
                        </button>
                      )}
                      {isCaseOwner && (
                        <>
                          <button onClick={() => moveItem(index, -1)} disabled={!index || recapturing} title="Naikan urutan" className="rounded-lg p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-30 transition-colors"><AppIcon name="ArrowUp" size={14} /></button>
                          <button onClick={() => moveItem(index, 1)} disabled={index === activeCase.items.length - 1 || recapturing} title="Turunkan urutan" className="rounded-lg p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-30 transition-colors"><AppIcon name="ArrowDown" size={14} /></button>
                        </>
                      )}
                      <button
                        onClick={() => openItem(item)}
                        disabled={saving || recapturing}
                        className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 flex items-center gap-1.5 ${item.render_status?.ready || !isCaseOwner
                          ? 'bg-slate-700 hover:bg-slate-600 text-slate-200'
                          : 'bg-cyan-600 hover:bg-cyan-500 text-white'
                          }`}
                      >
                        <AppIcon name={item.render_status?.ready || !isCaseOwner ? 'Eye' : 'Camera'} size={13} />
                        {!isCaseOwner
                          ? 'Review di Viewer (Read-Only)'
                          : String(item.source_instance_key || '').startsWith('capture:')
                            ? 'Inspect & Annotate in 2D'
                            : (item.render_status?.ready ? 'Buka viewer' : 'Buka di Viewer')}
                      </button>
                      {isCaseOwner && activeCase.items.length > 1 && (
                        <button
                          title="Hapus citra ini"
                          onClick={() => setActiveCase({ ...activeCase, items: normalizeOrders(activeCase.items.filter((candidate) => candidate.id !== item.id)) })}
                          className="rounded-lg p-1.5 text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 transition-colors"
                        >
                          <AppIcon name="Trash2" size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="grid gap-3 md:grid-cols-3">
                    <label className="text-xs text-slate-400">Jenis<select disabled={!isCaseOwner} className={`${inputClass} mt-1 disabled:opacity-75`} value={item.radiograph_type} onChange={(e) => patchItem(item.id, { radiograph_type: e.target.value })}>{RADIOGRAPH_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
                    <label className="text-xs text-slate-400">Nomor gigi<input disabled={!isCaseOwner} className={`${inputClass} mt-1 disabled:opacity-75`} placeholder="11, 12" value={(item.tooth_numbers || []).join(', ')} onChange={(e) => patchItem(item.id, { tooth_numbers: e.target.value.split(/[ ,]+/).filter(Boolean) })} /></label>
                    <label className="text-xs text-slate-400">Judul opsional<input disabled={!isCaseOwner} className={`${inputClass} mt-1 disabled:opacity-75`} value={item.title || ''} onChange={(e) => patchItem(item.id, { title: e.target.value })} /></label>
                    {item.findings && <div className="md:col-span-3 rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-200"><div className="font-semibold">Catatan temuan format lama</div><p className="mt-1 whitespace-pre-wrap">{item.findings}</p><p className="mt-2 text-amber-300/70">Catatan ini dipertahankan untuk kompatibilitas. Tambahkan temuan bernomor dan pilih anotasi lokasinya sebelum memperbarui gambar laporan.</p></div>}
                    <div className="md:col-span-3"><FindingEditor item={item} readOnly={!isCaseOwner} onChange={(structuredFindings) => patchItem(item.id, { structured_findings: structuredFindings })} /></div>
                  </div>
                </article>
              ))}
            </section>

            {isCaseOwner && activeCase.status !== 'FINALIZED' && (
              <section className="rounded-2xl border border-dashed border-primary bg-surface p-5 theme-transition">
                <h4 className="mb-3 font-semibold text-primary">Tambahkan citra pasien ini</h4>
                <SourceFields
                  sources={compatibleSources}
                  selectedSource={selectedSource}
                  setSelectedSource={setSelectedSource}
                  availableInstances={availableInstances}
                  selectedInstanceKey={selectedInstanceKey}
                  setSelectedInstanceKey={setSelectedInstanceKey}
                  loadingInstances={loadingInstances}
                  type={newType}
                  setType={setNewType}
                  teeth={newTeeth}
                  setTeeth={setNewTeeth}
                />
                <button onClick={addItem} className="mt-4 rounded-lg bg-accent-light border border-accent px-4 py-2 text-sm font-semibold text-accent hover:bg-accent hover:text-accent-text transition-all duration-200">
                  Tambahkan ke kasus
                </button>
              </section>
            )}

            <section className="rounded-2xl border border-primary bg-surface-elevated p-5 theme-transition">
              <h4 className="mb-3 font-semibold text-primary">Versi PDF tersimpan</h4>
              {activeCase.reports.length ? (
                <div className="space-y-2">
                  {activeCase.reports.map((report) => (
                    <button
                      key={report.id}
                      onClick={() => openAnalysisReport(activeCase.id, report.id).catch((error) => {
                        const msg = String(error?.message || '');
                        if (msg.includes('403') || msg.toLowerCase().includes('report')) {
                          setMessage('Laporan PDF tidak disertakan dalam izin share kasus ini.');
                        } else {
                          setMessage(msg || 'Gagal membuka laporan PDF.');
                        }
                      })}
                      className="flex w-full items-center justify-between rounded-xl border border-primary bg-surface px-4 py-3 text-sm hover:border-accent transition-all duration-200"
                    >
                      <span className="text-primary">Versi {report.version} • {report.status}</span>
                      <span className="text-xs text-muted">{new Date(report.created_at).toLocaleString('id-ID')} • {report.checksum.slice(0, 10)}</span>
                    </button>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted">Belum ada PDF.</p>
              )}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

function RenderStatusBadge({ status }) {
  const presentation = reportRenderStatusPresentation(status?.status);
  const dotColor = {
    ready: 'bg-emerald-400',
    stale: 'bg-orange-400',
    missing: 'bg-amber-400',
    legacy: 'bg-violet-400',
    invalid: 'bg-rose-400',
  }[presentation.tone];
  const classes = {
    ready: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25',
    stale: 'bg-orange-500/15 text-orange-300 border border-orange-500/25',
    missing: 'bg-amber-500/15 text-amber-300 border border-amber-500/25',
    legacy: 'bg-violet-500/15 text-violet-300 border border-violet-500/25',
    invalid: 'bg-rose-500/15 text-rose-300 border border-rose-500/25',
  }[presentation.tone];
  return (
    <span title={status?.message} className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[10px] font-semibold ${classes}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
      {presentation.label}
    </span>
  );
}

function CaseStatusBadge({ status, mini = false }) {
  const normalized = String(status || 'DRAFT').toUpperCase();
  const config = {
    DRAFT: { label: 'Draft', classes: 'bg-surface-hover text-muted border border-primary' },
    FINALIZED: { label: 'Final', classes: 'bg-success-light text-success border border-success' },
  }[normalized] || { label: normalized, classes: 'bg-surface-hover text-muted border border-primary' };
  return (
    <span className={`inline-flex items-center rounded-full font-semibold ${mini ? 'px-1.5 py-0.5 text-[9px]' : 'px-2.5 py-1 text-[10px]'} ${config.classes}`}>
      {config.label}
    </span>
  );
}

function FindingEditor({ item, onChange, readOnly = false }) {
  const findings = item.structured_findings || [];
  const [annotations, setAnnotations] = useState([]);
  const [loadingAnnotations, setLoadingAnnotations] = useState(false);
  const [error, setError] = useState('');

  const extractAnnotationDetails = (annotation) => {
    if (!annotation) return { title: '', description: '', region: '' };
    const title = annotation.label ||
      annotation.metadata?.finding_type ||
      annotation.metadata?.label ||
      annotation.metadata?.title ||
      annotation.metadata?.findingType ||
      '';
    const description = annotation.metadata?.clinical_notes ||
      annotation.metadata?.clinicalNotes ||
      annotation.metadata?.description ||
      annotation.metadata?.notes ||
      annotation.metadata?.comment ||
      '';
    let region = '';
    const tooth = annotation.metadata?.tooth_number ||
      annotation.metadata?.toothNumber ||
      annotation.metadata?.tooth ||
      annotation.metadata?.region ||
      '';
    if (tooth) {
      if (/^\d+$/.test(String(tooth))) {
        region = `Gigi ${tooth}`;
      } else {
        region = String(tooth);
      }
    }
    return { title, description, region };
  };

  useEffect(() => {
    let cancelled = false;
    setLoadingAnnotations(true);
    setError('');
    listAnalysisItemAnnotations(item)
      .then((rows) => {
        if (cancelled) return;
        setAnnotations(rows);

        if (readOnly) return;
        const isMeasurement = (type) => ['measurement', 'distance', 'line', 'polyline', 'angle', 'area', 'calibration', 'ruler', 'length'].includes(String(type || '').toLowerCase());
        const clinicalAnnotations = rows.filter((r) => !isMeasurement(r.type) && r.metadata?.clinical_record_type !== 'measurement');

        const currentFindings = item.structured_findings || [];
        const existingAnnotationIds = new Set(
          currentFindings.filter(f => f.annotation_id).map(f => String(f.annotation_id))
        );
        const unlinkedAnnotations = clinicalAnnotations.filter(
          ann => !existingAnnotationIds.has(String(ann.id))
        );

        if (currentFindings.length === 0 && clinicalAnnotations.length > 0) {
          const autoFindings = clinicalAnnotations.map((annotation, index) => {
            const details = extractAnnotationDetails(annotation);
            return {
              id: newId(),
              marker_number: index + 1,
              annotation_id: annotation.id,
              measurement_id: null,
              region: details.region || 'Regio tidak spesifik',
              tooth_numbers: details.region?.includes('Gigi') ? [details.region.replace('Gigi ', '')] : (item.tooth_numbers || []),
              title: details.title || 'Temuan Radiografi',
              description: details.description || 'Anotasi klinis terdeteksi.',
              annotation_type: annotation.type || annotation.annotation_type || null,
              display_order: index,
            };
          });
          onChange(autoFindings);
        } else if (unlinkedAnnotations.length > 0) {
          let maxMarker = Math.max(0, ...currentFindings.map(f => Number(f.marker_number) || 0));
          const newFindings = unlinkedAnnotations.map((annotation, i) => {
            maxMarker += 1;
            const details = extractAnnotationDetails(annotation);
            return {
              id: newId(),
              marker_number: maxMarker,
              annotation_id: annotation.id,
              measurement_id: null,
              region: details.region || 'Regio tidak spesifik',
              tooth_numbers: details.region?.includes('Gigi') ? [details.region.replace('Gigi ', '')] : (item.tooth_numbers || []),
              title: details.title || 'Temuan Radiografi',
              description: details.description || 'Anotasi klinis terdeteksi.',
              annotation_type: annotation.type || annotation.annotation_type || null,
              display_order: currentFindings.length + i,
            };
          });
          const validCurrent = currentFindings.filter(f => !f.annotation_id || clinicalAnnotations.some(ann => String(ann.id) === String(f.annotation_id)));
          onChange([...validCurrent, ...newFindings]);
        }
      })
      .catch((loadError) => { if (!cancelled) setError(loadError.message); })
      .finally(() => { if (!cancelled) setLoadingAnnotations(false); });
    return () => { cancelled = true; };
  }, [item.id, item.series_uid, item.study_id, item.viewer_type, item.source_instance_key]);

  const patchFinding = (id, patch) => onChange(findings.map((finding) => (
    finding.id === id ? { ...finding, ...patch } : finding
  )));

  const addFinding = () => {
    if (!annotations.length) {
      setError('Buat dan simpan anotasi lokasi di viewer terlebih dahulu.');
      return;
    }
    const markerNumber = Math.max(0, ...findings.map((finding) => Number(finding.marker_number) || 0)) + 1;
    const annotation = annotations.find((entry) => !findings.some((finding) => finding.annotation_id === entry.id)) || annotations[0];
    const details = extractAnnotationDetails(annotation);

    onChange([...findings, {
      id: newId(),
      marker_number: markerNumber,
      annotation_id: annotation.id,
      measurement_id: null,
      region: details.region,
      tooth_numbers: item.tooth_numbers || [],
      title: details.title,
      description: details.description,
      annotation_type: annotation.type || annotation.annotation_type || null,
      display_order: findings.length,
    }]);
  };

  return <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
    <div className="flex items-center justify-between gap-3">
      <div><div className="text-sm font-semibold text-slate-200">Marker dan temuan</div><p className="text-[11px] text-slate-500">Setiap nomor terhubung ke satu anotasi lokasi pada radiografi ini.</p></div>
      {!readOnly && <button type="button" onClick={addFinding} disabled={loadingAnnotations} className="rounded-lg border border-cyan-500/40 px-3 py-1.5 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/10 disabled:opacity-50">+ Tambah temuan</button>}
    </div>
    {loadingAnnotations && (
      <div className="mt-3 space-y-2" role="status" aria-live="polite">
        <div className="flex items-center gap-2 text-xs text-slate-400">
          <AppIcon name="Loader2" size={13} className="animate-spin text-[#8B7CF6]" />
          <span>Memuat anotasi tersimpan…</span>
        </div>
        <div className="h-12 w-full rounded-xl bg-slate-900/90 border border-slate-800 animate-pulse" />
      </div>
    )}
    {error && <p className="mt-3 text-xs text-rose-300">{error}</p>}
    {!loadingAnnotations && !annotations.length && !error && !findings.length && <p className="mt-3 rounded-lg bg-slate-900 p-3 text-xs text-slate-400">Belum ada anotasi tersimpan.</p>}
    <div className="mt-3 space-y-3">
      {findings.map((finding, index) => <div key={finding.id} className="grid gap-2 rounded-xl border border-slate-800 bg-slate-900 p-3 md:grid-cols-[52px_1.2fr_1fr_auto]">
        <div className="flex h-10 w-10 items-center justify-center rounded-full border-2 border-white bg-cyan-700 text-sm font-black text-white" title="Nomor marker stabil">{finding.marker_number}</div>
        <label className="text-[11px] text-slate-400">Anotasi lokasi<select disabled={readOnly} className={`${inputClass} mt-1 disabled:opacity-75`} value={finding.annotation_id || ''} onChange={(event) => {
          const annotation = annotations.find((entry) => entry.id === event.target.value);
          const details = extractAnnotationDetails(annotation);
          patchFinding(finding.id, {
            annotation_id: event.target.value,
            annotation_type: annotation?.type || annotation?.annotation_type || null,
            title: details.title || finding.title || '',
            description: details.description || finding.description || '',
            region: details.region || finding.region || ''
          });
        }}><option value="">Pilih anotasi…</option>{annotations.map((annotation) => <option key={annotation.id} value={annotation.id}>{annotation.label || annotation.metadata?.finding_type || annotation.type || annotation.annotation_type} — {annotation.id.slice(0, 8)}</option>)}</select></label>
        <label className="text-[11px] text-slate-400">Gigi / regio<input disabled={readOnly} className={`${inputClass} mt-1 disabled:opacity-75`} placeholder="Gigi 11 / regio anterior" value={finding.region || ''} onChange={(event) => patchFinding(finding.id, { region: event.target.value })} /></label>
        {!readOnly && <button type="button" title="Hapus temuan" onClick={() => onChange(findings.filter((entry) => entry.id !== finding.id).map((entry, order) => ({ ...entry, display_order: order })))} className="self-end rounded-lg p-2 text-rose-300 hover:bg-rose-500/10"><AppIcon name="Trash2" size={16} /></button>}
        <label className="text-[11px] text-slate-400 md:col-start-2">Judul singkat<input disabled={readOnly} className={`${inputClass} mt-1 disabled:opacity-75`} value={finding.title || ''} onChange={(event) => patchFinding(finding.id, { title: event.target.value })} /></label>
        <label className="text-[11px] text-slate-400 md:col-span-2">Uraian temuan<textarea disabled={readOnly} rows={2} className={`${inputClass} mt-1 disabled:opacity-75`} value={finding.description || ''} onChange={(event) => patchFinding(finding.id, { description: event.target.value, display_order: index })} /></label>
      </div>)}
    </div>
  </div>;
}

function SourceFields({
  sources,
  selectedSource,
  setSelectedSource,
  availableInstances,
  selectedInstanceKey,
  setSelectedInstanceKey,
  loadingInstances,
  type,
  setType,
  teeth,
  setTeeth
}) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <label className="text-xs text-muted md:col-span-2">
        Studi / series
        <select className={`${inputClass} mt-1`} value={selectedSource} onChange={(e) => setSelectedSource(e.target.value)}>
          <option value="">Pilih radiografi…</option>
          {sources.map((source) => (
            <option key={source.key} value={source.key}>{source.label}</option>
          ))}
        </select>
      </label>

      {selectedSource && availableInstances.length > 1 && (
        <div className="md:col-span-2 space-y-1.5">
          <span className="text-xs text-muted font-medium">Instance / Frame citra:</span>
          {loadingInstances ? (
            <div className="space-y-2" role="status" aria-live="polite">
              <div className="flex items-center gap-2 text-xs text-muted">
                <AppIcon name="Loader2" size={13} className="animate-spin text-accent" />
                <span>Memuat daftar instance citra…</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 dentist-skeleton">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className="h-14 rounded-xl border border-primary animate-pulse" />
                ))}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {availableInstances.map((inst) => (
                <button
                  type="button"
                  key={inst.source_instance_key}
                  onClick={() => setSelectedInstanceKey(inst.source_instance_key)}
                  className={`flex flex-col items-center p-2 rounded-xl border text-left transition-all ${selectedInstanceKey === inst.source_instance_key
                    ? 'border-accent bg-accent-light text-primary font-semibold'
                    : 'border-primary bg-surface hover:bg-surface-hover text-muted'
                    }`}
                >
                  <span className="text-xs">{inst.display_label || `Image ${inst.instance_number || inst.image_index + 1}`}</span>
                  {inst.source_kind && inst.source_kind !== SOURCE_KIND.DICOM && (
                    <span className="text-[9px] font-mono px-1 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30 uppercase tracking-wide">
                      {inst.source_kind.replace('_', ' ')}
                    </span>
                  )}
                  <span className="text-[10px] opacity-75 font-mono truncate max-w-full" title={inst.source_instance_key}>
                    {inst.sop_instance_uid ? `UID:${inst.sop_instance_uid.slice(-8)}` : inst.source_instance_key.slice(-20)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <label className="text-xs text-muted">
        Jenis radiografi
        <select className={`${inputClass} mt-1`} value={type} onChange={(e) => setType(e.target.value)}>
          {RADIOGRAPH_TYPES.map(([value, label]) => (
            <option key={value} value={value}>{label}</option>
          ))}
        </select>
      </label>

      <label className="text-xs text-muted">
        Nomor gigi (wajib periapikal)
        <input className={`${inputClass} mt-1`} placeholder="11, 36" value={teeth} onChange={(e) => setTeeth(e.target.value)} />
      </label>
    </div>
  );
}
