import test from 'node:test';
import assert from 'node:assert/strict';

import {
  MAX_UPLOAD_BYTES,
  classifyUploadError,
  formatStorageSize,
  isOsJunkFile,
  prepareUploadSelection,
} from './uploadValidation.mjs';

test('isOsJunkFile accurately filters macOS and Windows system files', () => {
  assert.equal(isOsJunkFile({ name: '.DS_Store', webkitRelativePath: 'RSGM_P0193/.DS_Store' }), true);
  assert.equal(isOsJunkFile({ name: '._slice001.dcm', webkitRelativePath: 'RSGM_P0193/._slice001.dcm' }), true);
  assert.equal(isOsJunkFile({ name: 'Thumbs.db', webkitRelativePath: 'RSGM_P0193/Thumbs.db' }), true);
  assert.equal(isOsJunkFile({ name: 'desktop.ini', webkitRelativePath: 'RSGM_P0193/desktop.ini' }), true);
  assert.equal(isOsJunkFile({ name: 'slice001.dcm', webkitRelativePath: '__MACOSX/RSGM_P0193/slice001.dcm' }), true);

  assert.equal(isOsJunkFile({ name: 'CT_0001.dcm', webkitRelativePath: 'RSGM_P0193/CT_0001.dcm' }), false);
  assert.equal(isOsJunkFile({ name: '00001', webkitRelativePath: 'RSGM_P0193/00001' }), false);
  assert.equal(isOsJunkFile({ name: 'Panoramic-P0193.jpg', webkitRelativePath: 'RSGM_P0193/Panoramic-P0193.jpg' }), false);
});

test('prepareUploadSelection filters junk, computes totals, and detects study folder name', () => {
  const selection = prepareUploadSelection([
    { name: '.DS_Store', size: 6148, webkitRelativePath: 'RSGM_P0193/.DS_Store' },
    { name: '._0001', size: 4096, webkitRelativePath: 'RSGM_P0193/._0001' },
    { name: '0001', size: 524288, webkitRelativePath: 'RSGM_P0193/0001' },
    { name: '0002', size: 524288, webkitRelativePath: 'RSGM_P0193/0002' },
  ], { quotaRemainingBytes: 1024 * 1024 * 1024 });

  assert.equal(selection.ok, true);
  assert.equal(selection.validFiles.length, 2);
  assert.equal(selection.ignoredFiles.length, 2);
  assert.equal(selection.totalBytes, 1024 * 1024);
  assert.equal(selection.folderName, 'RSGM_P0193');
});

test('prepareUploadSelection rejects empty, over-512MB, and over-quota selections with clear messages', () => {
  const onlyJunk = prepareUploadSelection([
    { name: '.DS_Store', size: 6148, webkitRelativePath: 'Case/.DS_Store' },
  ]);
  assert.equal(onlyJunk.ok, false);
  assert.equal(onlyJunk.errorCode, 'no_valid_files');
  assert.match(onlyJunk.errorMessage, /1 OS system file ignored/);

  const overServerLimit = prepareUploadSelection([
    { name: 'huge.vol', size: MAX_UPLOAD_BYTES + 10 * 1024 * 1024, webkitRelativePath: 'Huge/huge.vol' },
  ]);
  assert.equal(overServerLimit.ok, false);
  assert.equal(overServerLimit.errorCode, 'exceeds_server_limit');
  assert.match(overServerLimit.errorMessage, /512\.0 MB/);

  const overQuota = prepareUploadSelection([
    { name: 'slice.dcm', size: 120 * 1024 * 1024, webkitRelativePath: 'Case/slice.dcm' },
  ], { quotaRemainingBytes: 80 * 1024 * 1024 });
  assert.equal(overQuota.ok, false);
  assert.equal(overQuota.errorCode, 'exceeds_quota');
  assert.match(overQuota.errorMessage, /120\.0 MB/);
  assert.match(overQuota.errorMessage, /80\.0 MB/);
});

test('formatStorageSize and classifyUploadError produce crisp user-facing messages', () => {
  assert.equal(formatStorageSize(0), '0 B');
  assert.equal(formatStorageSize(1536), '1.5 KB');
  assert.equal(formatStorageSize(256 * 1024 * 1024), '256.0 MB');
  assert.equal(formatStorageSize(2 * 1024 * 1024 * 1024), '2.00 GB');

  assert.match(classifyUploadError(0, null, true), /retry/i);
  assert.match(classifyUploadError(413, { error: { message: 'Storage quota exceeded' } }), /Storage quota exceeded/);
  assert.match(classifyUploadError(500, null), /Retry Upload/i);
});
