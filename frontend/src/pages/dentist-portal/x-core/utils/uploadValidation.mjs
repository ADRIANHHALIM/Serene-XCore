export const MAX_UPLOAD_BYTES = 512 * 1024 * 1024;

export const UPLOAD_STAGES = Object.freeze({
  IDLE: 'idle',
  VALIDATING: 'validating',
  UPLOADING: 'uploading',
  SCANNING: 'scanning',
  READY: 'ready',
  ERROR: 'error',
  CANCELLED: 'cancelled',
});

const IGNORED_FILENAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);

export function normalizeRelativePath(fileOrPath) {
  const raw = typeof fileOrPath === 'string'
    ? fileOrPath
    : (fileOrPath?.webkitRelativePath || fileOrPath?.relativePath || fileOrPath?.name || '');
  return String(raw).replace(/\\/g, '/').trim();
}

export function isOsJunkFile(fileOrPath) {
  const normalized = normalizeRelativePath(fileOrPath);
  if (!normalized) return false;

  const segments = normalized.split('/').map((s) => s.trim()).filter(Boolean);
  if (segments.length === 0) return false;

  if (segments.some((seg) => seg.toLowerCase() === '__macosx')) {
    return true;
  }

  const filename = segments[segments.length - 1];
  const lower = filename.toLowerCase();
  if (IGNORED_FILENAMES.has(lower)) return true;
  if (filename.startsWith('._')) return true;

  return false;
}

const EXPORT_ASSET_DIRECTORIES = new Set(['bin', 'viewer', 'system', 'icons', 'assets', 'resources', 'photo_proc']);
const UNSUPPORTED_EXTENSIONS = new Set([
  'exe', 'dll', 'msi', 'com', 'bat', 'cmd', 'inf', 'ini', 'sys', 'so', 'dylib',
  'vti', 'json', 'txt', 'xml', 'gif', 'zip', 'tar', 'gz', 'py', 'js', 'html',
  'css', 'log', 'sql', 'md', 'pdf', 'zsttmp', 'tmp',
]);
const IMAGE_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'bmp', 'webp', 'tif', 'tiff']);
const CLINICAL_EXTENSIONS = new Set(['dcm', 'dcom', 'dicom', 'ima', 'vol']);

function uploadFileKind(file) {
  if (isOsJunkFile(file)) return 'ignored';
  const segments = normalizeRelativePath(file).toLowerCase().split('/').filter(Boolean);
  const name = segments.at(-1) || '';
  if (!name) return 'ignored';
  if (name === 'photo_proc.txt') return 'candidate';
  const extension = name.includes('.') ? name.split('.').at(-1) : '';
  if (UNSUPPORTED_EXTENSIONS.has(extension)) return 'ignored';
  if (IMAGE_EXTENSIONS.has(extension)) {
    if (/^(?:capture|scout|pixelgain.*)\.tiff?$/.test(name)) return 'ignored';
    const assetName = /^(?:logo|icon|button|splash|toolbar)(?:[_. -]|\d)/.test(name);
    const assetDirectory = segments.slice(0, -1).some(segment => EXPORT_ASSET_DIRECTORIES.has(segment));
    return assetName || assetDirectory ? 'ignored' : 'candidate';
  }
  if (!extension || CLINICAL_EXTENSIONS.has(extension) || /^[0-9._-]+$/.test(name)) return 'candidate';
  return 'probe';
}

/** Unknown suffixes are supported by the scanner only with a DICOM Part 10 marker. */
export async function findDicomFilesWithUnusualExtensions(files) {
  const recognized = new Set();
  for (const file of files) {
    if (uploadFileKind(file) !== 'probe' || file.size < 132) continue;
    const header = new Uint8Array(await file.slice(128, 132).arrayBuffer());
    if (header.length === 4 && String.fromCharCode(...header) === 'DICM') recognized.add(file);
  }
  return recognized;
}

export function formatStorageSize(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value === 0) return '0 B';
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  if (value < 1024 * 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  return `${(value / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function detectStudyFolderName(validFiles, fallbackFolderName = null) {
  if (typeof fallbackFolderName === 'string' && fallbackFolderName.trim()) {
    return fallbackFolderName.trim();
  }
  if (!Array.isArray(validFiles) || validFiles.length === 0) {
    return 'Upload';
  }
  for (const file of validFiles) {
    const rel = normalizeRelativePath(file);
    const parts = rel.split('/').filter(Boolean);
    if (parts.length > 1) {
      return parts[0];
    }
  }
  const singleName = String(validFiles[0]?.name || '').trim();
  if (singleName) {
    return singleName.replace(/\.[^.]+$/, '') || singleName;
  }
  return 'Upload';
}

export function prepareUploadSelection(rawFiles = [], options = {}) {
  const maxBytes = Number.isFinite(Number(options.maxBytes))
    ? Number(options.maxBytes)
    : MAX_UPLOAD_BYTES;
  const quotaRemainingBytes = options.quotaRemainingBytes != null && Number.isFinite(Number(options.quotaRemainingBytes))
    ? Math.max(0, Number(options.quotaRemainingBytes))
    : null;

  // File identity is local to this selection. Never infer equality from a name or UID.
  const list = Array.from(new Set(Array.from(rawFiles || []).filter(Boolean)));
  const validFiles = [];
  const ignoredFiles = [];
  let totalBytes = 0;

  for (const file of list) {
    const kind = uploadFileKind(file);
    if (kind === 'ignored' || (kind === 'probe' && !options.recognizedDicom?.has(file))) {
      ignoredFiles.push(file);
      continue;
    }
    validFiles.push(file);
    totalBytes += Math.max(0, Number(file.size) || 0);
  }

  const folderName = detectStudyFolderName(list, options.detectedFolderName || null);
  const ignoredBytes = ignoredFiles.reduce((sum, file) => sum + Math.max(0, Number(file.size) || 0), 0);

  if (validFiles.length === 0) {
    const junkNote = ignoredFiles.length > 0
      ? ` (${ignoredFiles.length} unsupported or non-clinical file${ignoredFiles.length === 1 ? '' : 's'} ignored)`
      : '';
    return {
      ok: false,
      errorCode: 'no_valid_files',
      errorMessage: `No valid study files selected${junkNote}. Choose a folder containing DICOM or radiograph files.`,
      validFiles,
      ignoredFiles,
      ignoredBytes,
      totalBytes: 0,
      folderName,
    };
  }

  // Each FormData file requires at least "Content-Disposition: form-data; " (32 bytes).
  // Bound only guaranteed overhead. The browser chooses the actual boundary.
  const cannotFitBody = totalBytes + 32 * validFiles.length > MAX_UPLOAD_BYTES;
  if (totalBytes > maxBytes || cannotFitBody) {
    return {
      ok: false,
      errorCode: 'exceeds_server_limit',
      errorMessage: cannotFitBody
        ? `Files and multipart headers exceed the upload limit of ${formatStorageSize(MAX_UPLOAD_BYTES)}.`
        : `Selection size (${formatStorageSize(totalBytes)}) exceeds the maximum upload limit of ${formatStorageSize(maxBytes)}.`,
      validFiles,
      ignoredFiles,
      ignoredBytes,
      totalBytes,
      folderName,
    };
  }

  if (quotaRemainingBytes !== null && totalBytes > quotaRemainingBytes) {
    return {
      ok: false,
      errorCode: 'exceeds_quota',
      errorMessage: `Selection size (${formatStorageSize(totalBytes)}) exceeds your remaining storage quota (${formatStorageSize(quotaRemainingBytes)}).`,
      validFiles,
      ignoredFiles,
      ignoredBytes,
      totalBytes,
      folderName,
    };
  }

  return {
    ok: true,
    errorCode: null,
    errorMessage: null,
    validFiles,
    ignoredFiles,
    ignoredBytes,
    totalBytes,
    folderName,
  };
}

export function classifyUploadError(status, payload = null, isNetworkError = false) {
  if (isNetworkError) {
    return 'Upload interrupted due to a network connection error. Your selected files are still ready to retry.';
  }
  const serverMessage = payload?.error?.message || (typeof payload?.error === 'string' ? payload.error : null);
  if (status === 401) {
    return 'Your session has expired. Please log in again and retry.';
  }
  if (status === 413 || status === 507) {
    return serverMessage || 'Upload rejected because it exceeds the server size limit or account storage quota.';
  }
  if (status === 408 || status === 504) {
    return 'The upload timed out while waiting for the server. Click Retry Upload to try again.';
  }
  if (status >= 500) {
    return serverMessage || `Server error (${status}) while saving study. Your files are kept—click Retry Upload.`;
  }
  return serverMessage || `Upload failed (HTTP ${status || 'error'}). Review the selected folder and retry.`;
}

function readAllDirectoryEntries(directoryReader) {
  return new Promise((resolve, reject) => {
    const collected = [];
    const readNext = () => {
      directoryReader.readEntries(
        (batch) => {
          if (!batch || batch.length === 0) {
            resolve(collected);
            return;
          }
          collected.push(...batch);
          readNext();
        },
        (err) => reject(err)
      );
    };
    readNext();
  });
}

async function traverseEntry(entry, prefix = '') {
  if (!entry) return [];
  if (entry.isFile) {
    return new Promise((resolve) => {
      entry.file(
        (file) => {
          const relPath = prefix ? `${prefix}/${file.name}` : file.name;
          try {
            Object.defineProperty(file, 'relativePath', {
              value: relPath,
              configurable: true,
            });
          } catch (_) { }
          resolve([file]);
        },
        () => resolve([])
      );
    });
  }
  if (entry.isDirectory) {
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    try {
      const entries = await readAllDirectoryEntries(entry.createReader());
      const nested = [];
      for (const child of entries) {
        const files = await traverseEntry(child, nextPrefix);
        nested.push(...files);
      }
      return nested;
    } catch (_) {
      return [];
    }
  }
  return [];
}

/**
 * Recursively collects dropped files (including nested directories with >100 entries)
 * from a browser DragEvent DataTransfer.
 */
export async function collectDroppedFiles(dataTransfer) {
  if (!dataTransfer) return { files: [], detectedFolderName: null };

  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .filter((item) => item.kind === 'file' && typeof item.webkitGetAsEntry === 'function')
    .map((item) => {
      try {
        return item.webkitGetAsEntry();
      } catch (_) {
        return null;
      }
    })
    .filter(Boolean);

  if (entries.length > 0) {
    const firstDir = entries.find((e) => e.isDirectory);
    const detectedFolderName = firstDir ? firstDir.name : null;
    const files = [];
    for (const entry of entries) {
      const collected = await traverseEntry(entry, '');
      files.push(...collected);
    }
    return { files, detectedFolderName };
  }

  return {
    files: dataTransfer.files ? Array.from(dataTransfer.files) : [],
    detectedFolderName: null,
  };
}
