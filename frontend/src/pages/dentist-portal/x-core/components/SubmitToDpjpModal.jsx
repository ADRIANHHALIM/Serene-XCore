import React, { useEffect, useMemo, useRef, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';
import ModalPortal from '../../../../components/ui/ModalPortal';
import { aiHttp } from '../../../../utils/httpClient';
import { getAccessToken } from '../../../../utils/auth/tokenStorage';
import {
  assignStudentSupervisor,
  listSupervisorDentists,
  resubmitStudentApproval,
} from '../utils/studentApprovalsApi';

export const WorkstationSubmitButton = ({ submission = null, onClick, className = '' }) => {
  if (typeof onClick !== 'function') return null;

  const status = submission?.status || null;
  let label = 'Submit Case';
  let icon = 'Send';
  let toneClass = 'bg-sky-600 text-white hover:bg-sky-500 border border-sky-400/30';
  let title = 'Submit kasus & hasil analisis ke Supervisor / DPJP';

  if (status === 'revision_requested') {
    label = 'Resubmit Case';
    icon = 'RefreshCw';
    toneClass = 'bg-sky-600 text-white hover:bg-sky-500 border border-sky-300/40';
    title = submission?.note
      ? `Revisi diminta DPJP: ${submission.note}`
      : 'Revisi diminta DPJP — klik untuk kirim ulang';
  } else if (status === 'pending') {
    label = 'Pending DPJP';
    icon = 'Clock';
    toneClass = 'border border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25';
    title = `Menunggu review DPJP (${submission?.supervisorName || 'DPJP'}) · v${submission?.submissionVersion || 1}`;
  } else if (status === 'approved') {
    label = 'DPJP Approved';
    icon = 'CheckCircle2';
    toneClass = 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25';
    title = `Disetujui DPJP (${submission?.supervisorName || 'DPJP'}) — Final Decision Locked`;
  } else if (status === 'rejected') {
    label = 'DPJP Rejected';
    icon = 'XCircle';
    toneClass = 'border border-rose-500/40 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25';
    title = `Ditolak DPJP (${submission?.supervisorName || 'DPJP'}) — Final Decision Locked`;
  }

  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition ${toneClass} ${className}`}
    >
      <AppIcon name={icon} size={14} />
      <span>{label}</span>
    </button>
  );
};

const SubmitToDpjpModal = ({
  isOpen,
  onClose,
  initialStudy = null,
  initialAnalysisCase = null,
  existingSubmission = null,
  onSubmitted,
}) => {
  const [supervisors, setSupervisors] = useState([]);
  const [studies, setStudies] = useState([]);
  const [analysisCases, setAnalysisCases] = useState([]);
  const [selectedStudyId, setSelectedStudyId] = useState('');
  const [selectedCaseId, setSelectedCaseId] = useState('');
  const [selectedSupervisorId, setSelectedSupervisorId] = useState('');
  const [note, setNote] = useState('');
  const [createNewMode, setCreateNewMode] = useState(false);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [error, setError] = useState('');

  const activeExisting = createNewMode ? null : existingSubmission;
  const isResubmitFlow = activeExisting?.status === 'revision_requested';
  const isAlreadyActiveOrLocked = Boolean(
    activeExisting && ['pending', 'approved', 'rejected'].includes(activeExisting.status)
  );

  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    setLoading(true);
    setError('');
    setNote('');
    setCreateNewMode(false);
    setSelectedSupervisorId(
      existingSubmission?.supervisorDentistId ? String(existingSubmission.supervisorDentistId) : ''
    );
    setSelectedStudyId(initialStudy?.id ? String(initialStudy.id) : '');
    setSelectedCaseId(
      initialAnalysisCase?.id
        ? String(initialAnalysisCase.id)
        : existingSubmission?.analysisCaseId
          ? String(existingSubmission.analysisCaseId)
          : ''
    );

    const token = getAccessToken();
    const fetchStudies = initialStudy
      ? Promise.resolve([initialStudy])
      : fetch('/api/v1/x-core/studies', {
          headers: { Authorization: `Bearer ${token}` },
        })
          .then((res) => (res.ok ? res.json() : []))
          .catch(() => []);

    const fetchCases = initialAnalysisCase
      ? Promise.resolve([initialAnalysisCase])
      : aiHttp
          .get('/x-core/analysis-cases')
          .then((res) => res.data?.cases || [])
          .catch(() => []);

    Promise.all([listSupervisorDentists(), fetchStudies, fetchCases])
      .then(([dentists, studyRows, caseRows]) => {
        if (!active) return;
        const ownedStudies = (Array.isArray(studyRows) ? studyRows : []).filter(
          (s) => s?.xcoreAccessScope !== 'shared_with_me' && s?.xcoreAccessScope !== 'clinic'
        );
        setSupervisors(dentists || []);
        setStudies(ownedStudies);
        setAnalysisCases(Array.isArray(caseRows) ? caseRows : []);

        if (!initialStudy?.id && !initialAnalysisCase?.id && ownedStudies.length === 1) {
          setSelectedStudyId(String(ownedStudies[0].id));
        }
        if (initialStudy?.id && !initialAnalysisCase?.id && !existingSubmission?.analysisCaseId) {
          const matchedCase = (Array.isArray(caseRows) ? caseRows : []).find(
            (c) => String(c?.clinical_data?.workspace_study) === String(initialStudy.id)
              && c?.status !== 'FINALIZED'
          ) || (Array.isArray(caseRows) ? caseRows : []).find(
            (c) => String(c?.clinical_data?.workspace_study) === String(initialStudy.id)
          );
          if (matchedCase?.id) {
            setSelectedCaseId(String(matchedCase.id));
          }
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err?.response?.data?.message || err?.message || 'Gagal memuat daftar DPJP dan studi.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [isOpen, initialStudy, initialAnalysisCase, existingSubmission]);

  const selectedStudy = useMemo(
    () => studies.find((s) => String(s.id) === String(selectedStudyId)) || initialStudy || null,
    [studies, selectedStudyId, initialStudy]
  );

  const selectedCase = useMemo(
    () => analysisCases.find((c) => String(c.id) === String(selectedCaseId)) || initialAnalysisCase || null,
    [analysisCases, selectedCaseId, initialAnalysisCase]
  );

  const filteredCases = useMemo(() => {
    if (!selectedStudy) return analysisCases;
    const studyPatientId = selectedStudy.patientId ?? selectedStudy.realPatientId ?? selectedStudy.patient_id;
    if (!studyPatientId) return analysisCases;
    return analysisCases.filter(
      (c) => !c.patient_id || Number(c.patient_id) === Number(studyPatientId)
    );
  }, [analysisCases, selectedStudy]);

  if (!isOpen) return null;

  const canSubmit = isResubmitFlow
    ? !submitting
    : Boolean(selectedSupervisorId && (selectedStudyId || selectedCaseId) && !submitting);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!canSubmit || isAlreadyActiveOrLocked || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError('');
    try {
      let result;
      if (isResubmitFlow && activeExisting?.id) {
        result = await resubmitStudentApproval(activeExisting.id, {
          ...(selectedCaseId ? { analysisCaseId: selectedCaseId } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        });
      } else {
        const studyPatientId =
          selectedStudy?.patientId ??
          selectedStudy?.realPatientId ??
          selectedStudy?.patient_id ??
          selectedCase?.patient_id ??
          null;

        const payload = {
          supervisorDentistId: Number(selectedSupervisorId),
          ...(selectedStudyId ? { studyId: Number(selectedStudyId) } : {}),
          ...(studyPatientId ? { patientId: Number(studyPatientId) } : {}),
          ...(selectedCaseId ? { analysisCaseId: selectedCaseId } : {}),
          ...(note.trim() ? { note: note.trim() } : {}),
        };
        result = await assignStudentSupervisor(payload);
      }

      onSubmitted?.(result);
      onClose?.();
    } catch (err) {
      setError(
        err?.response?.data?.error?.message ||
          err?.response?.data?.message ||
          err?.response?.data?.error ||
          err?.message ||
          'Gagal mengirim kasus ke DPJP.'
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <ModalPortal>
      <div
        className="fixed inset-0 z-[220] flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        aria-labelledby="submit-dpjp-modal-title"
        onClick={onClose}
      >
        <form
          onSubmit={handleSubmit}
          onClick={(e) => e.stopPropagation()}
          className="w-full max-w-lg rounded-2xl border border-primary bg-surface-elevated p-6 shadow-2xl space-y-4"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <h3 id="submit-dpjp-modal-title" className="text-lg font-bold text-primary">
                {isResubmitFlow
                  ? 'Resubmit Revision ke DPJP'
                  : isAlreadyActiveOrLocked
                    ? 'Status Pengajuan DPJP'
                    : 'Submit Case to DPJP'}
              </h3>
              <p className="mt-0.5 text-xs text-secondary">
                {isResubmitFlow
                  ? 'Kirim ulang hasil perbaikan dari workstation X-Core langsung ke DPJP.'
                  : isAlreadyActiveOrLocked
                    ? 'Ringkasan status pengajuan kasus studi ini kepada Supervisor / DPJP.'
                    : 'Kirim pemeriksaan beserta anotasi & planning dari workstation X-Core ke DPJP.'}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              aria-label="Close submit modal"
              className="rounded-lg p-1.5 text-muted hover:bg-primary/10 hover:text-primary disabled:opacity-50"
            >
              <AppIcon name="X" size={18} />
            </button>
          </div>

          {loading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-xs text-secondary" role="status">
              <AppIcon name="Loader2" size={16} className="animate-spin text-[#483AA0] dark:text-[#8B7CF6]" />
              <span>Memuat data studi &amp; daftar DPJP…</span>
            </div>
          ) : isAlreadyActiveOrLocked ? (
            <div className="space-y-3">
              <div className="rounded-xl border border-primary bg-canvas p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-primary">
                    DPJP: {activeExisting.supervisorName}
                  </span>
                  <span className="rounded border border-primary px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-primary">
                    {activeExisting.status} · v{activeExisting.submissionVersion || 1}
                  </span>
                </div>
                <div className="text-secondary">{activeExisting.supervisorEmail}</div>
                {activeExisting.note && (
                  <div className="rounded-lg border border-primary/50 bg-surface p-2.5 text-primary">
                    “{activeExisting.note}”
                  </div>
                )}
                {(activeExisting.status === 'approved' || activeExisting.status === 'rejected') && (
                  <div className="inline-flex items-center gap-1.5 pt-1 text-[11px] font-medium text-secondary">
                    <AppIcon name="Lock" size={12} />
                    <span>Final Decision Locked · Riwayat keputusan tersimpan di My Submissions</span>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setCreateNewMode(true)}
                  className="text-xs font-semibold text-sky-500 hover:underline"
                >
                  + Submit pengajuan baru ke DPJP lain
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-xl bg-accent px-4 py-2 text-xs font-semibold text-white hover:bg-accent-hover"
                >
                  Tutup
                </button>
              </div>
            </div>
          ) : (
            <>
              {isResubmitFlow && (
                <div className="rounded-xl border border-sky-500/35 bg-sky-500/10 p-3.5 text-xs space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sky-700 dark:text-sky-200">
                      Revision Requested · DPJP: {activeExisting.supervisorName}
                    </span>
                    <span className="font-mono text-[10px] text-sky-600 dark:text-sky-300">
                      v{activeExisting.submissionVersion || 1} → v{(activeExisting.submissionVersion || 1) + 1}
                    </span>
                  </div>
                  {activeExisting.note && (
                    <div className="rounded-lg border border-sky-500/25 bg-canvas px-3 py-2 text-primary">
                      <span className="font-semibold text-sky-500">Catatan DPJP: </span>
                      <span>“{activeExisting.note}”</span>
                    </div>
                  )}
                </div>
              )}

              {!isResubmitFlow && (
                <div className="flex items-center gap-2 rounded-xl border border-sky-500/25 bg-sky-500/10 px-3 py-2 text-[11px] text-sky-700 dark:text-sky-200">
                  <AppIcon name="GitBranch" size={14} className="shrink-0" />
                  <span>
                    Pilih Studi/Kasus → Pilih Supervisor DPJP → Status <strong>Pending Review</strong>
                  </span>
                </div>
              )}

              <div className="space-y-3.5">
                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-secondary">
                    Studi / Pemeriksaan {initialStudy ? '(Aktif di Workstation)' : ''}
                  </label>
                  {initialStudy ? (
                    <div className="mt-1.5 rounded-xl border border-primary bg-canvas px-3 py-2.5 text-xs text-primary">
                      <div className="font-semibold">
                        {initialStudy.patient?.name || initialStudy.patientName || 'Pasien'} ·{' '}
                        {initialStudy.originalName || initialStudy.description || `Study #${initialStudy.id}`}
                      </div>
                    </div>
                  ) : (
                    <select
                      value={selectedStudyId}
                      onChange={(e) => setSelectedStudyId(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-primary bg-canvas px-3 py-2 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-sky-500"
                    >
                      <option value="">-- Pilih studi / pemeriksaan --</option>
                      {studies.map((st) => {
                        const pName = st.patient?.name || st.patientName || 'Tanpa pasien';
                        const label = st.originalName || st.description || st.folderName || `Study #${st.id}`;
                        return (
                          <option key={st.id} value={String(st.id)}>
                            {pName} — {label}
                          </option>
                        );
                      })}
                    </select>
                  )}
                </div>

                {!isResubmitFlow && (
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wide text-secondary">
                      Supervisor / DPJP (Wajib)
                    </label>
                    <select
                      required
                      value={selectedSupervisorId}
                      onChange={(e) => setSelectedSupervisorId(e.target.value)}
                      className="mt-1.5 w-full rounded-xl border border-primary bg-canvas px-3 py-2 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-sky-500"
                    >
                      <option value="">Select DPJP Supervisor</option>
                      {supervisors.map((doc) => (
                        <option key={doc.id} value={String(doc.id)}>
                          {doc.fullName}
                          {doc.specialization ? ` — ${doc.specialization}` : ''} ({doc.email})
                        </option>
                      ))}
                    </select>
                    {supervisors.length === 0 && (
                      <p className="mt-1 text-[11px] text-amber-400">
                        Belum ada akun dokter (DPJP) aktif yang terdaftar.
                      </p>
                    )}
                  </div>
                )}

                {analysisCases.length > 0 && (
                  <div>
                    <label className="block text-xs font-semibold uppercase tracking-wide text-secondary">
                      Analysis Case {initialAnalysisCase ? '(Terpilih)' : '(Opsional)'}
                    </label>
                    {initialAnalysisCase ? (
                      <div className="mt-1.5 rounded-xl border border-primary bg-canvas px-3 py-2.5 text-xs text-primary">
                        <div className="font-semibold">{initialAnalysisCase.title}</div>
                      </div>
                    ) : (
                      <select
                        value={selectedCaseId}
                        onChange={(e) => setSelectedCaseId(e.target.value)}
                        className="mt-1.5 w-full rounded-xl border border-primary bg-canvas px-3 py-2 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-sky-500"
                      >
                        <option value="">-- Hubungkan analysis case (opsional) --</option>
                        {filteredCases.map((c) => (
                          <option key={c.id} value={String(c.id)}>
                            {c.title} ({c.status})
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-semibold uppercase tracking-wide text-secondary">
                    {isResubmitFlow ? 'Catatan Perbaikan Revisi (Opsional)' : 'Catatan Pengajuan untuk DPJP (Opsional)'}
                  </label>
                  <textarea
                    rows={2}
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder={
                      isResubmitFlow
                        ? 'Jelaskan perbaikan yang sudah dilakukan untuk DPJP...'
                        : 'Ringkas temuan utama atau bagian yang perlu direview DPJP...'
                    }
                    className="mt-1.5 w-full rounded-xl border border-primary bg-canvas px-3 py-2 text-xs text-primary focus:outline-none focus:ring-1 focus:ring-sky-500"
                  />
                </div>

                {!selectedStudyId && !selectedCaseId && studies.length === 0 && analysisCases.length === 0 && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-200">
                    Anda belum memiliki studi atau kasus analisis. Upload radiografi / CBCT di X-Core Gallery terlebih dahulu sebelum mengirim ke DPJP.
                  </div>
                )}
              </div>

              {error && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-200">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={submitting}
                  className="rounded-xl border border-primary px-4 py-2 text-xs font-semibold text-secondary hover:bg-primary/5 disabled:opacity-50"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="inline-flex items-center gap-2 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {submitting ? (
                    <AppIcon name="Loader2" size={14} className="animate-spin" />
                  ) : (
                    <AppIcon name={isResubmitFlow ? 'RefreshCw' : 'Send'} size={14} />
                  )}
                  <span>
                    {submitting
                      ? 'Mengirim…'
                      : isResubmitFlow
                        ? 'Resubmit Revision'
                        : 'Submit Case'}
                  </span>
                </button>
              </div>
            </>
          )}
        </form>
      </div>
    </ModalPortal>
  );
};

export default SubmitToDpjpModal;
