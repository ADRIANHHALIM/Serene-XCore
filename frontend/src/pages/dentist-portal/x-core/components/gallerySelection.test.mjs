import assert from 'node:assert/strict';
import test from 'node:test';
import { findGalleryStudy, workstationSelection } from './gallerySelection.mjs';

const study = {
    id: 42,
    folderName: 'scan',
    classification: '2D',
    series: [
        { series_uid: 'a', status: 'pending', type: 'Panoramic' },
        { series_uid: 'b', status: 'ready', type: '3D Volume', classification: '3D' },
    ],
};

test('workstation links resolve only the requested study in the available list', () => {
    const studies = [{ id: 41 }, study];
    assert.equal(findGalleryStudy(studies, '42'), study);
    assert.equal(findGalleryStudy(studies, 'scan'), study);
    assert.ok(!findGalleryStudy(studies, 'unknown'));
    assert.ok(!findGalleryStudy(studies, null));
});

test('workstation picks a ready series by default and honors an explicit series and view', () => {
    assert.deepEqual(workstationSelection(study), {
        ...study, selectedSeriesUid: 'b', selectedSeriesType: '3D Volume', classification: '3D',
    });
    assert.deepEqual(workstationSelection(study, 'a', 'panoramic'), {
        ...study, selectedSeriesUid: 'a', selectedSeriesType: 'Panoramic', preferredViewerType: 'panoramic',
    });
    assert.equal(workstationSelection({ series: [study.series[0]] }).selectedSeriesUid, 'a');
});

test('missing, failed or unrecognized selections leave navigation to the gallery', () => {
    assert.equal(workstationSelection(null), null);
    assert.equal(workstationSelection({ series: [], seriesLoadState: 'service-error' }), null);
    assert.equal(workstationSelection(study, 'unknown'), null);
});
