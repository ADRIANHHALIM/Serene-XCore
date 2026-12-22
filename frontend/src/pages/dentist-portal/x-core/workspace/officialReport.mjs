import { http } from '../../../../utils/httpClient';
import { sameSource } from './officialItem.mjs';

const BASE = '/x-core/analysis-cases';
export const patientOf = (study) => study.patient?.id ?? study.patientId ?? study.patient_id ?? null;

/** The case this workspace made for the study before, so a new report is its next version. */
export async function findCase(study) {
  const patient = String(patientOf(study));
  const { data } = await http.get(BASE);
  return (data?.cases || []).find((one) => String(one.patient_id) === patient && one.status !== 'FINALIZED' && String(one.clinical_data?.workspace_study) === String(study.id)) || null;
}

/**
 * Saves the case with its pictures and has the server make the PDF from them.
 * `figures` are the names of what they show, `pictures(i)` gives { ANNOTATED, CLEAN? } of figure `i`; `onStep(i, all)` tells how far it is.
 */
export async function makeReport({ study, title, words, items, figures, pictures, onStep }) {
  const known = await findCase(study);
  const { conclusion, ...clinical } = words;
  // A picture in the same place keeps its identity; the earlier reports have copies of theirs.
  const before = known ? (await http.get(`${BASE}/${known.id}`)).data.case.items : [];
  const placed = items.map((item) => ({ ...item, id: before.find((one) => sameSource(one, item))?.id }));
  const body = { title, conclusion, status: 'DRAFT', clinical_data: { ...known?.clinical_data, ...clinical, workspace_study: study.id }, items: placed };
  const { data } = known ? await http.put(`${BASE}/${known.id}`, body) : await http.post(BASE, { ...body, patient_id: Number(patientOf(study)) });
  const made = data.case;
  const saved = [...made.items].sort((a, b) => a.display_order - b.display_order);
  for (const [i, item] of saved.entries()) {
    onStep(i + 1, saved.length);
    /* eslint-disable no-await-in-loop -- one picture at a time keeps every request small */
    const { ANNOTATED, CLEAN } = await pictures(i);
    const metadata = { report_render_version: 2, figure: figures[i], marker_count: items[i].structured_findings.length };
    await http.put(`${BASE}/${made.id}/items/${item.id}/render`, { renders: { ANNOTATED: { data_url: ANNOTATED, metadata }, ...(CLEAN ? { CLEAN: { data_url: CLEAN, metadata } } : {}) } });
    /* eslint-enable no-await-in-loop */
  }
  const { data: { report } } = await http.post(`${BASE}/${made.id}/reports`, { status: 'DRAFT' });
  const pdf = await http.get(`${BASE}/${made.id}/reports/${report.id}/pdf`, { responseType: 'blob' });
  return { version: report.version, caseId: made.id, pdf: pdf.data };
}
