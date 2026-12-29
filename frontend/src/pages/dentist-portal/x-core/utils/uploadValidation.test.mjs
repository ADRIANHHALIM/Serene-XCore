import assert from 'node:assert/strict';
import test from 'node:test';
import { findDicomFilesWithUnusualExtensions, prepareUploadSelection } from './uploadValidation.mjs';

function file(path, size, dicom = false) {
  return {
    name: path.split('/').at(-1),
    webkitRelativePath: path,
    size,
    slice: () => new Blob([dicom ? 'DICM' : 'DATA']),
  };
}

test('filters a mixed vendor export before calculating upload bytes', async () => {
  const clinical = [
    file('Patient/DCM/001.DCM', 100),
    file('Patient/DCM/I0001', 100),
    file('Patient/DCM/001.002', 100),
    file('Patient/Images/Panoramic.JPG', 100),
    file('Patient/CT/scan.vol', 100),
    file('Patient/DCM/unusual.dat', 200, true),
  ];
  const ignored = [
    file('Patient/bin/viewer/system.dll', 500),
    file('Patient/bin/browser/background.jpg', 500),
    file('Patient/Viewer/logo.png', 500),
    file('Patient/autorun.inf', 500),
    file('Patient/Series_01/frame.pak', 500),
    file('Patient/capture.tif', 500),
  ];
  const files = [...clinical, ...ignored];
  const recognizedDicom = await findDicomFilesWithUnusualExtensions(files);
  const result = prepareUploadSelection(files, { recognizedDicom, maxBytes: 700, quotaRemainingBytes: null });
  assert.equal(result.ok, true);
  assert.equal(result.folderName, 'Patient');
  assert.deepEqual(result.validFiles, clinical);
  assert.deepEqual(result.ignoredFiles, ignored);
  assert.equal(result.totalBytes, 700);
  assert.equal(result.ignoredBytes, 3000);
});

test('keeps original Morita metadata and rejects selections with only unsupported files', () => {
  assert.equal(prepareUploadSelection([file('Patient/Viewer/setup.exe', 200)]).errorCode, 'no_valid_files');
  assert.deepEqual(
    prepareUploadSelection([file('photo_proc.txt', 50), file('slice.bmp', 100)]).validFiles.map(item => item.name),
    ['photo_proc.txt', 'slice.bmp'],
  );
});

test('avoids transfers that cannot fit even minimal multipart headers', () => {
  const limit = 512 * 1024 * 1024;
  assert.equal(prepareUploadSelection([file('a.vol', limit - 1024)]).ok, true);
  assert.equal(prepareUploadSelection([file('a.vol', limit)]).ok, false);
  assert.equal(prepareUploadSelection([file('a.vol', limit - 40), file('b.dcm', 1)]).ok, false);
  assert.equal(prepareUploadSelection([file('a.vol', 700)], { maxBytes: 700 }).ok, true);
});

test('collapses only repeated references in a single selection', () => {
  const first = file('a/1.dcm', 4096);
  const second = file('a/1.dcm', 4096);
  const other = file('b/1.dcm', 4096);
  const selection = prepareUploadSelection([first, first, second, other]);
  assert.equal(selection.totalBytes, 12288);
  assert.deepEqual(selection.validFiles, [first, second, other]);
  assert.equal(prepareUploadSelection([first]).totalBytes, 4096);
});

test('keeps TIFF radiographs and filters export assets and calibration files', () => {
  const images = [file('Study/Panorama.TIF', 20), file('Study/Ceph.tiff', 30)];
  const ignored = [
    file('Study/Capture.TIF', 20),
    file('Study/scout.tiff', 20),
    file('Study/PixelGain01.tif', 20),
    file('Study/viewer/background.tiff', 20),
  ];
  const selection = prepareUploadSelection([...images, ...ignored], { quotaRemainingBytes: null });
  assert.deepEqual(selection.validFiles, images);
  assert.deepEqual(selection.ignoredFiles, ignored);
  assert.equal(selection.totalBytes, 50);
});
