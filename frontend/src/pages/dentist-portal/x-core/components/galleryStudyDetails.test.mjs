import test from 'node:test';
import assert from 'node:assert/strict';
import { formatGalleryStudy, galleryStudyDetails } from './scan3DGalleryState.mjs';

test('gallery reads the linked patient and the recorded scan metadata', () => {
    const study = {
        patientId: 42, patient: { name: 'Synthetic patient', date_of_birth: '2000-02-29', gender: 'female' },
        studyDate: '2026-01-02', description: 'Synthetic scan',
        metadata: { PatientName: 'Old image name', PatientSex: 'M', manufacturer: 'Example', manufacturerModelName: 'Model A' },
    };
    assert.deepEqual(galleryStudyDetails(study), {
        birthDate: '2000-02-29', gender: 'Perempuan', description: 'Synthetic scan', manufacturer: 'Example', model: 'Model A',
    });
    assert.equal(formatGalleryStudy(study).patientName, 'Synthetic patient');
    assert.equal(formatGalleryStudy(study).dateDisplay, '2026-01-02');
});

test('missing linked demographics stay empty even when the image has old demographics', () => {
    const metadata = { PatientBirthDate: '20000229', PatientSex: 'M' };
    assert.equal(galleryStudyDetails({ patientId: 42, patient: {}, metadata }).birthDate, 'Belum diisi');
    assert.equal(galleryStudyDetails({ patientId: 42, patient: {}, metadata }).gender, 'Belum diisi');
    assert.equal(galleryStudyDetails({ metadata }).birthDate, '2000-02-29');
    assert.equal(galleryStudyDetails({ metadata }).model, 'Tidak tercatat pada sumber');
});
