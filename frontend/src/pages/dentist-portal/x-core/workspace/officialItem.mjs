const uuid = () => crypto.randomUUID();

const SOURCE = ['study_id', 'series_uid', 'sop_instance_uid', 'image_index'];
export const sameSource = (one, other) => SOURCE.every((key) => String(one[key] ?? '') === String(other[key] ?? ''));

/** One picture of the report as the server keeps it. Every finding points at its record. */
export function itemOf(figure, order, { study, volume, instance }) {
  return {
    study_id: Number(study.id),
    series_uid: volume.seriesUid,
    source_kind: 'DICOM',
    // Several pictures of one scan are told apart by their place in the report.
    ...(volume.flat
      ? { sop_instance_uid: instance?.sop_instance_uid ?? null, instance_number: instance?.instance_number ?? null, image_index: instance?.image_index ?? null }
      : { image_index: order }),
    viewer_type: volume.flat ? '2d' : 'slice',
    radiograph_type: 'OTHER',
    tooth_numbers: figure.teeth,
    display_order: order,
    title: figure.title,
    findings: figure.text,
    structured_findings: figure.findings.map(({ object, teeth, title, text, recordId }, i) => ({
      id: uuid(), marker_number: figure.numbers[object.id], display_order: i, annotation_id: recordId, tooth_numbers: teeth, title, description: text,
    })),
  };
}
