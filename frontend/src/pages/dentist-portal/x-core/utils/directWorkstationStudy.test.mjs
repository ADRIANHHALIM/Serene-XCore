import test from 'node:test';
import assert from 'node:assert/strict';
import {
    findCachedWorkstationStudy,
    readCachedWorkstationSessionStudy,
    resolveDirectWorkstationStudy,
    writeCachedWorkstationSessionStudy,
} from './directWorkstationStudy.mjs';
import { clearClinicalClientCache } from '../../../../utils/auth/clearClinicalCache.mjs';

const sampleStudy = {
    id: 1,
    folderName: 'study_1_cbct',
    originalName: 'RSGM_P0193',
    modality: 'CBCT',
    status: 'ready',
    studyDate: '2026-12-20',
    patientId: 42,
    patient: { id: 42, name: 'Pasien Uji' },
    metadata: { PatientID: 'P-0193' },
};

const sampleSeries = [
    {
        series_uid: '1.2.3.100',
        type: '2D Image',
        classification: '2D',
        status: 'ready',
    },
    {
        series_uid: '1.2.3.200',
        type: '3D Volume',
        classification: '3D',
        status: 'ready',
    },
];

test('resolveDirectWorkstationStudy selects requested seriesUid and maps viewer fields', () => {
    const resolved = resolveDirectWorkstationStudy({
        studyPayload: sampleStudy,
        seriesCards: sampleSeries,
        totalSeries: 2,
        requestedSeriesUid: '1.2.3.200',
        requestedViewMode: '3d',
        isReadOnly: true,
    });

    assert.equal(resolved.id, 1);
    assert.equal(resolved.patientName, 'Pasien Uji');
    assert.equal(resolved.selectedSeriesUid, '1.2.3.200');
    assert.equal(resolved.selectedSeriesType, '3D Volume');
    assert.equal(resolved.classification, '3D');
    assert.equal(resolved.preferredViewerType, '3d');
    assert.equal(resolved.readOnly, true);
    assert.equal(resolved.totalSeries, 2);
});

test('resolveDirectWorkstationStudy falls back to first ready series when seriesUid is omitted', () => {
    const resolved = resolveDirectWorkstationStudy({
        studyPayload: sampleStudy,
        seriesCards: [
            { series_uid: '1.2.3.pending', type: '3D Volume', classification: '3D', status: 'pending' },
            { series_uid: '1.2.3.ready', type: '3D Volume', classification: '3D', status: 'ready' },
        ],
    });

    assert.equal(resolved.selectedSeriesUid, '1.2.3.ready');
    assert.equal(resolved.selectedSeriesType, '3D Volume');
});

test('resolveDirectWorkstationStudy preserves requestedSeriesUid when seriesCards is empty', () => {
    const resolved = resolveDirectWorkstationStudy({
        studyPayload: sampleStudy,
        seriesCards: [],
        requestedSeriesUid: '1.2.392.200036.9133.3.1.127919.4.20240117102857379',
    });

    assert.equal(
        resolved.selectedSeriesUid,
        '1.2.392.200036.9133.3.1.127919.4.20240117102857379',
    );
    assert.deepEqual(resolved.series, []);
});

test('findCachedWorkstationStudy returns cached study only when series are hydrated', () => {
    const hydrated = { ...sampleStudy, series: sampleSeries };
    const unhydrated = { ...sampleStudy, id: 2, series: [] };

    assert.equal(findCachedWorkstationStudy([hydrated, unhydrated], '1'), hydrated);
    assert.equal(findCachedWorkstationStudy([hydrated, unhydrated], 'study_1_cbct'), hydrated);
    assert.equal(findCachedWorkstationStudy([hydrated, unhydrated], '2'), null);
    assert.equal(findCachedWorkstationStudy(null, '1'), null);
});

test('sessionStorage workstation study cache round-trips and clears on logout cleanup', () => {
    const map = new Map();
    const fakeSession = {
        get length() { return map.size; },
        key: (i) => Array.from(map.keys())[i] ?? null,
        getItem: (k) => (map.has(k) ? map.get(k) : null),
        setItem: (k, v) => map.set(k, String(v)),
        removeItem: (k) => map.delete(k),
    };

    const hydrated = { ...sampleStudy, series: sampleSeries };
    writeCachedWorkstationSessionStudy(7, hydrated, fakeSession);
    fakeSession.setItem('xcore.auth.sessionProfile', JSON.stringify({ user: { id: 7 } }));

    const restored = readCachedWorkstationSessionStudy(7, '1', fakeSession);
    assert.equal(restored.id, 1);
    assert.equal(readCachedWorkstationSessionStudy(99, '1', fakeSession), null);

    clearClinicalClientCache({ storage: null, sessionStore: fakeSession });
    assert.equal(readCachedWorkstationSessionStudy(7, '1', fakeSession), null);
    assert.equal(fakeSession.getItem('xcore.auth.sessionProfile'), null);
});
