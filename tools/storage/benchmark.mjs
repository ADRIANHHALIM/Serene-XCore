import { readdir, lstat } from 'node:fs/promises';
import { openAsBlob } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { prepareUploadSelection, findDicomFilesWithUnusualExtensions } from '../../frontend/src/pages/dentist-portal/x-core/utils/uploadValidation.mjs';

async function collect(root, relative = '', files = []) {
  for (const name of await readdir(join(root, relative))) {
    const path = join(root, relative, name);
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw Error();
    if (info.isDirectory()) await collect(root, relative + name + '/', files);
    if (info.isFile()) {
      const blob = await openAsBlob(path);
      files.push(Object.assign(blob, { name, webkitRelativePath: 'sample/' + relative + name }));
    }
  }
  return files;
}

try {
  const root = process.env.PSO_SAMPLE;
  const files = root ? await collect(root) :
    ['a.dcm', 'b.vol', 'viewer.exe', 'lib.dll'].map(name =>
      new File([new Uint8Array(65536)], name));
  const recognizedDicom = await findDicomFilesWithUnusualExtensions(files);
  const selection = prepareUploadSelection(files, { recognizedDicom });
  const form = new FormData();
  for (const file of selection.validFiles) {
    form.append('files', file, file.webkitRelativePath || file.name);
  }
  form.append('originalFolderName', selection.folderName || 'sample');
  let serialized = 0;
  for await (const chunk of new Response(form).body) serialized += chunk.length;
  const original = files.reduce((sum, f) => sum + f.size, 0);
  const candidates = selection.totalBytes;
  if (!root) assert.equal(candidates, 131072);
  assert.ok(serialized > candidates);
  console.log({ files: files.length, original, candidates, serialized,
    savings: original ? 1 - candidates / original : null });
} catch {
  console.error('Pengukuran gagal. Periksa sampel lokal dan versi Node.');
  process.exitCode = 1;
}
