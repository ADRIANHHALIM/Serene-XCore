import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { approvalNotes } from './utils/approvalNotes.mjs';
import SideBar from '../ui/SideBar';
import Icon from '../../../components/AppIcon';
import { useAuth } from '../../../contexts/AuthContext';
import { isDentistUser, isStudentUser } from '../../../utils/clinicRoles';
import {
  decideStudentApproval,
  getStudentApprovalDetail,
  listDpjpApprovals,
  listStudentSupervisors,
  resubmitStudentApproval,
} from './utils/studentApprovalsApi';
import SubmittedRadiographPreview from './components/SubmittedRadiographPreview';
import SubmitToDpjpModal from './components/SubmitToDpjpModal';
import { buildImagingUrl } from './utils/imagingUrl';
import { aiHttp } from '../../../utils/httpClient';
import { openAnalysisReport } from '../../../features/x-core-analysis/api';

const STATUS_TABS = [
  { id: 'pending', label: 'Pending Review' },
  { id: 'revision_requested', label: 'Revision' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'all', label: 'All' },
];

const statusLabel = (status) => {
  if (status === 'approved') return 'Approved';
  if (status === 'rejected') return 'Rejected';
  if (status === 'revision_requested') return 'Revision Requested';
  return 'Pending Review';
};

const statusBadgeClass = (status) => {
  if (status === 'approved') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40';
  if (status === 'rejected') return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40';
  if (status === 'revision_requested') return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40';
  return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40';
};

const StudentApprovalsPage = () => {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const approvalIdParam = searchParams.get('approvalId');
  const isDentist = isDentistUser(user);
  const isStudent = isStudentUser(user);
  const canAccessPage = isDentist || isStudent;

  const [statusFilter, setStatusFilter] = useState(isDentist ? 'pending' : 'all');
  const [approvals, setApprovals] = useState([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const [selectedDetail, setSelectedDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [decisionNote, setDecisionNote] = useState('');
  const [resubmitNote, setResubmitNote] = useState('');
  const [submittingId, setSubmittingId] = useState(null);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [openingReportCaseId, setOpeningReportCaseId] = useState(null);

  const handleOpenCasePdf = async (caseId) => {
    setOpeningReportCaseId(caseId);
    setError(null);
    try {
      const res = await aiHttp.get(`/x-core/analysis-cases/${caseId}/reports`);
      const reports = res.data?.reports || [];
      if (!reports.length) {
        setError('Belum ada laporan PDF yang diterbitkan untuk analysis case ini.');
        return;
      }
      await openAnalysisReport(caseId, reports[0].id);
    } catch (err) {
      setError(
        err?.response?.data?.error?.message
        || err?.response?.data?.message
        || err?.message
        || 'Gagal membuka laporan PDF.'
      );
    } finally {
      setOpeningReportCaseId(null);
    }
  };

  const loadApprovals = useCallback(async () => {
    if (!canAccessPage) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (isDentist) {
        const data = await listDpjpApprovals(statusFilter);
        setApprovals(data.approvals);
        setPendingCount(data.pendingCount);
      } else {
        const items = await listStudentSupervisors();
        const filtered = statusFilter === 'all'
          ? items
          : items.filter((item) => item.status === statusFilter);
        setApprovals(filtered);
        setPendingCount(items.filter((item) => item.status === 'pending').length);
      }
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Failed to load student approvals');
    } finally {
      setLoading(false);
    }
  }, [canAccessPage, isDentist, statusFilter]);

  useEffect(() => {
    loadApprovals();
  }, [loadApprovals]);

  useEffect(() => {
    setSelectedDetail(null);
    setDecisionNote('');
    setResubmitNote('');
    if (!canAccessPage || !/^[1-9][0-9]*$/.test(approvalIdParam || '')) {
      setDetailLoading(false);
      return undefined;
    }
    let current = true;
    setDetailLoading(true);
    setError(null);
    getStudentApprovalDetail(approvalIdParam).then((detail) => {
      if (current) setSelectedDetail(detail);
    }).catch((err) => {
      if (current) setError(err?.response?.data?.message || err?.message || 'Failed to load student submission detail');
    }).finally(() => {
      if (current) setDetailLoading(false);
    });
    return () => { current = false; };
  }, [approvalIdParam, canAccessPage]);

  const returnParam = approvalIdParam ? `&approvalId=${encodeURIComponent(approvalIdParam)}` : '';

  const handleDecision = async (approvalId, decision) => {
    setSubmittingId(approvalId);
    setError(null);
    try {
      await decideStudentApproval(approvalId, decision, decisionNote);
      await loadApprovals();
      if (selectedDetail?.approval?.id === approvalId) {
        const refreshed = await getStudentApprovalDetail(approvalId);
        setSelectedDetail(current => current?.approval?.id === approvalId ? refreshed : current);
      }
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Failed to submit decision');
    } finally {
      setSubmittingId(null);
    }
  };

  const handleResubmit = async (approvalId) => {
    setSubmittingId(approvalId);
    setError(null);
    try {
      await resubmitStudentApproval(approvalId, {
        note: resubmitNote.trim() || undefined,
      });
      setResubmitNote('');
      await loadApprovals();
      if (selectedDetail?.approval?.id === approvalId) {
        const refreshed = await getStudentApprovalDetail(approvalId);
        setSelectedDetail(current => current?.approval?.id === approvalId ? refreshed : current);
      }
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Failed to resubmit revision');
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas text-primary">
      <div className="hidden md:block"><SideBar /></div>
      <main className="flex-1 min-w-0 p-3 md:p-6">
        <Link to="/x-core" className="mb-3 inline-flex min-h-11 items-center gap-2 px-2 text-sm font-semibold md:hidden">
          <Icon name="ArrowLeft" size={16} /> X-Core
        </Link>
        <div className="w-full space-y-5">
          <header className="relative overflow-hidden rounded-3xl border border-slate-800 bg-gradient-to-br from-slate-950 via-slate-900 to-slate-800 p-6 text-white shadow-theme-lg">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/10 bg-white/10 text-sky-300">
                  <Icon name="ClipboardCheck" size={24} />
                </div>
                <div>
                  <h1 className="text-xl font-bold tracking-tight text-white">
                    {isDentist ? 'Student Approval' : 'My DPJP Submissions'}
                  </h1>
                  <p className="mt-0.5 text-xs text-slate-300">
                    {isDentist
                      ? 'Review student DPJP assignments, inspect series & analysis results in read-only mode, and approve, request revision, or reject submissions.'
                      : 'Track DPJP review status, read evaluation notes, and resubmit revisions when requested.'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {isStudent && (
                  <button
                    type="button"
                    onClick={() => setSubmitModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-400"
                  >
                    <Icon name="Send" size={14} />
                    <span>Submit Case</span>
                  </button>
                )}
                {STATUS_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => { setStatusFilter(tab.id); setSearchParams({}, { replace: true }); }}
                    className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                      statusFilter === tab.id
                        ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {tab.label}
                    {tab.id === 'pending' && pendingCount > 0 ? ` (${pendingCount})` : ''}
                  </button>
                ))}
              </div>
            </div>
          </header>

          {!canAccessPage && (
            <div className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-800 dark:text-amber-200">
              Only Dentist (DPJP) or Student accounts can access this page.
            </div>
          )}

          {error && (
            <div className="rounded-2xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs font-medium text-rose-700 dark:text-rose-200">
              {error}
            </div>
          )}

          {canAccessPage && (
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <section className={approvalIdParam ? "hidden min-w-0 space-y-3 xl:block" : "min-w-0 space-y-3"}>
                {loading ? (
                  <div className="rounded-xl border border-primary bg-surface-elevated p-6 text-center text-xs text-secondary">
                    Loading submissions...
                  </div>
                ) : approvals.length === 0 ? (
                  <div className="rounded-xl border border-primary bg-surface-elevated p-6 text-center space-y-3">
                    <div className="text-xs text-secondary">
                      No {statusFilter === 'all' ? '' : statusLabel(statusFilter).toLowerCase()} submissions found.
                    </div>
                    {isStudent && (
                      <button
                        type="button"
                        onClick={() => setSubmitModalOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-500"
                      >
                        <Icon name="Send" size={13} />
                        <span>Submit Case to DPJP</span>
                      </button>
                    )}
                  </div>
                ) : (
                  approvals.map((item) => {
                    const isSelected = selectedDetail?.approval?.id === item.id;
                    return (
                      <div
                        key={item.id}
                        className={`rounded-xl border p-4 transition ${
                          isSelected
                            ? 'border-sky-500/60 bg-sky-500/10'
                            : 'border-primary bg-surface-elevated hover:border-slate-600'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold text-primary">
                              {isDentist ? item.studentName : `DPJP: ${item.supervisorName}`}
                            </div>
                            <div className="text-[11px] text-secondary">
                              {isDentist ? item.studentEmail : item.supervisorEmail} · v{item.submissionVersion || 1}
                            </div>
                          </div>
                          <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusBadgeClass(item.status)}`}>
                            {statusLabel(item.status)}
                          </span>
                        </div>

                        <div className="mt-2.5 space-y-1 text-xs text-secondary">
                          {item.patientName && <div>Patient: <span className="text-primary">{item.patientName}</span></div>}
                          {item.studyDescription && <div>Study: <span className="text-primary">{item.studyDescription}</span></div>}
                          {item.analysisCaseTitle && <div>Case: <span className="text-primary">{item.analysisCaseTitle}</span></div>}
                          {approvalNotes(item).student && <div className="break-words text-secondary">Student note · {approvalNotes(item).student}</div>}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSearchParams({ approvalId: String(item.id) })}
                            className="rounded-lg border border-primary bg-canvas px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-slate-800"
                          >
                            {isDentist ? 'Inspect Read-Only' : 'View Details'}
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </section>

              <section className={approvalIdParam ? "min-w-0" : "hidden min-w-0 xl:block"}>
                <button type="button" onClick={() => setSearchParams({})}
                  className="mb-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold xl:hidden">
                  <Icon name="ArrowLeft" size={16} /> Back to submissions
                </button>
                {detailLoading ? (
                  <div className="rounded-xl border border-primary bg-surface-elevated p-6 text-center text-xs text-secondary">
                    Loading detail...
                  </div>
                ) : !selectedDetail ? (
                  <div className="rounded-xl border border-dashed border-primary bg-surface-elevated/40 p-8 text-center text-xs text-secondary">
                    Select a submission to inspect series, analysis cases, implant plans, and review history.
                  </div>
                ) : (
                  <div className="space-y-4 rounded-xl border border-primary bg-surface-elevated p-5">
                    {isDentist && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                        <span className="inline-flex items-center gap-1.5">
                          <Icon name="Lock" size={14} />
                          Read-Only · Student Submission
                        </span>
                        <span className="font-mono text-[10px] uppercase">
                          Edit / Save / Delete Disabled for DPJP
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
                      <div className="rounded-lg border border-primary bg-canvas p-3">
                        <div className="text-[10px] uppercase text-secondary">
                          {isDentist ? 'Student' : 'DPJP Supervisor'}
                        </div>
                        <div className="mt-0.5 font-semibold text-primary">
                          {isDentist ? selectedDetail.approval.studentName : selectedDetail.approval.supervisorName}
                        </div>
                        <div className="text-[11px] text-secondary">
                          {isDentist ? selectedDetail.approval.studentEmail : selectedDetail.approval.supervisorEmail}
                        </div>
                        {selectedDetail.approval.patientName && (
                          <div className="mt-1 text-[11px] text-secondary">
                            Patient: <span className="font-medium text-primary">{selectedDetail.approval.patientName}</span>
                          </div>
                        )}
                      </div>
                      <div className="rounded-lg border border-primary bg-canvas p-3">
                        <div className="text-[10px] uppercase text-secondary">Status · Version</div>
                        <div className="mt-1 flex items-center gap-2">
                          <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusBadgeClass(selectedDetail.approval.status)}`}>
                            {statusLabel(selectedDetail.approval.status)}
                          </span>
                          <span className="font-mono text-[11px] text-secondary">
                            v{selectedDetail.approval.submissionVersion || 1}
                          </span>
                        </div>
                        {approvalNotes(selectedDetail.approval).submittedAt && (
                          <div className="mt-1 font-mono text-[10px] text-secondary">
                            Submitted: {String(approvalNotes(selectedDetail.approval).submittedAt).slice(0, 19).replace('T', ' ')}
                          </div>
                        )}
                      </div>
                    </div>

                    <div>
                      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-xs font-semibold uppercase tracking-wide text-secondary">
                          Submitted Case Gallery &amp; Series ({selectedDetail.series?.length || 0})
                        </h2>
                        {(selectedDetail.studies || []).length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {selectedDetail.studies.map((st) => {
                              const openReadOnly = isDentist;
                              const viewerParams = new URLSearchParams();
                              if (openReadOnly) viewerParams.set('readOnly', '1');
                              if (approvalIdParam) viewerParams.set('approvalId', approvalIdParam);
                              const viewerQs = viewerParams.toString();
                              const viewerTo = `/x-core/studies/${encodeURIComponent(st.id)}${viewerQs ? `?${viewerQs}` : ''}`;
                              return (
                                <Link
                                  key={st.id}
                                  to={viewerTo}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-sky-500"
                                >
                                  <Icon name="FolderOpen" size={13} />
                                  {openReadOnly
                                    ? `Open Viewer (Read-Only): ${st.studyDescription || st.studyUid}`
                                    : selectedDetail.approval.status === 'revision_requested'
                                      ? `Perbaiki di Viewer: ${st.studyDescription || st.studyUid}`
                                      : `Open Viewer: ${st.studyDescription || st.studyUid}`}
                                </Link>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      {(selectedDetail.series || []).length > 0 ? (
                        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                          {selectedDetail.series.map((ser) => {
                            const parentStudy = (selectedDetail.studies || []).find((s) => Number(s.id) === Number(ser.studyId));
                            const studyId = parentStudy?.id;
                            const studyFolder = parentStudy?.studyUid || '';
                            const is3DSeries = Number(ser.instanceCount || 0) > 1
                              || String(ser.modality || '').toUpperCase().includes('CBCT')
                              || String(ser.modality || '').toUpperCase() === 'CT';
                            const thumbPath = is3DSeries
                              ? `/thumbnail/${studyFolder}/${ser.seriesUid}`
                              : `/image/${studyFolder}/${ser.seriesUid}`;
                            const thumbUrl = studyFolder ? buildImagingUrl(thumbPath) : '';
                            const seriesAnnotations = (selectedDetail.annotations || []).filter(
                              (a) => Number(a.studyId) === Number(studyId) && a.seriesUid === ser.seriesUid
                            );
                            const seriesPlan = (selectedDetail.implantPlans || []).find(
                              (p) => Number(p.studyId) === Number(studyId) && p.seriesUid === ser.seriesUid
                            );
                            const seriesImplantCount = Array.isArray(seriesPlan?.implants) ? seriesPlan.implants.length : 0;
                            const seriesNerveCount = Array.isArray(seriesPlan?.nerveCanals)
                              ? seriesPlan.nerveCanals.filter((c) => Array.isArray(c?.points) && c.points.length > 0).length
                              : 0;
                            const roParam = isDentist ? '&readOnly=1' : '';
                            const encodedSeries = encodeURIComponent(ser.seriesUid || '');

                            return (
                              <div
                                key={ser.id}
                                className="overflow-hidden rounded-xl border border-primary bg-canvas flex flex-col justify-between"
                              >
                                <div className="relative aspect-video bg-slate-950 flex items-center justify-center overflow-hidden">
                                  {thumbUrl && !is3DSeries && Number(ser.instanceCount) === 1 ? (
                                    <SubmittedRadiographPreview
                                      key={thumbUrl}
                                      src={thumbUrl}
                                      alt={ser.seriesDescription || ser.seriesUid}
                                      studyFolder={studyFolder}
                                      seriesUid={ser.seriesUid}
                                      plan={seriesPlan}
                                      annotations={seriesAnnotations}
                                    />
                                  ) : thumbUrl ? (
                                    <img
                                      src={thumbUrl}
                                      alt={ser.seriesDescription || ser.seriesUid}
                                      className="h-full w-full object-contain"
                                      onError={(e) => {
                                        e.currentTarget.style.display = 'none';
                                      }}
                                    />
                                  ) : (
                                    <Icon name={is3DSeries ? 'Box' : 'Image'} size={28} className="text-slate-600" />
                                  )}
                                  <span className={`absolute left-2 top-2 rounded px-2 py-0.5 text-[10px] font-bold uppercase text-white ${
                                    is3DSeries ? 'bg-indigo-600/90' : 'bg-emerald-600/90'
                                  }`}>
                                    {is3DSeries ? '3D CBCT' : (ser.modality || '2D')}
                                  </span>
                                  <span className="absolute bottom-2 right-2 rounded bg-black/75 px-2 py-0.5 font-mono text-[10px] text-slate-200">
                                    {ser.instanceCount} {ser.instanceCount === 1 ? 'image' : 'slices'}
                                  </span>
                                </div>

                                <div className="p-3 space-y-2.5">
                                  <div>
                                    <div className="truncate text-xs font-semibold text-primary" title={ser.seriesDescription || ser.seriesUid}>
                                      {ser.seriesDescription || ser.seriesUid}
                                    </div>
                                    <div className="mt-1 flex flex-wrap gap-1.5 text-[10px] font-semibold">
                                      <span className={`rounded px-1.5 py-0.5 ${seriesAnnotations.length > 0 ? 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300' : 'bg-surface text-secondary'}`}>
                                        {seriesAnnotations.length} Tags
                                      </span>
                                      <span className={`rounded px-1.5 py-0.5 ${seriesImplantCount > 0 ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300' : 'bg-surface text-secondary'}`}>
                                        {seriesImplantCount} Implants
                                      </span>
                                      {seriesNerveCount > 0 && (
                                        <span className="rounded bg-rose-500/15 px-1.5 py-0.5 text-rose-700 dark:text-rose-300">
                                          {seriesNerveCount} Nerves
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  {studyId && (
                                    <div className="flex flex-wrap gap-1.5">
                                      {is3DSeries ? (
                                        <>
                                          <Link
                                            to={`/x-core/workstation/${encodeURIComponent(studyId)}?seriesUid=${encodedSeries}&viewMode=3d${roParam}${returnParam}`}
                                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500"
                                          >
                                            <Icon name="Box" size={12} />
                                            <span>3D</span>
                                          </Link>
                                          <Link
                                            to={`/x-core/workstation/${encodeURIComponent(studyId)}?seriesUid=${encodedSeries}&viewMode=slice${roParam}${returnParam}`}
                                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-primary bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-primary hover:bg-primary/5"
                                          >
                                            <Icon name="SlidersHorizontal" size={12} />
                                            <span>MPR</span>
                                          </Link>
                                          <Link
                                            to={`/x-core/workstation/${encodeURIComponent(studyId)}?seriesUid=${encodedSeries}&viewMode=linked${roParam}${returnParam}`}
                                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-primary bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-primary hover:bg-primary/5"
                                          >
                                            <Icon name="LayoutGrid" size={12} />
                                            <span>Quad</span>
                                          </Link>
                                        </>
                                      ) : (
                                        <Link
                                          to={`/x-core/workstation/${encodeURIComponent(studyId)}?seriesUid=${encodedSeries}&viewMode=2d${roParam}${returnParam}`}
                                          className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-sky-500"
                                        >
                                          <Icon name="Eye" size={12} />
                                          <span>{isDentist ? 'Review 2D (Read-Only)' : 'Buka 2D Viewer'}</span>
                                        </Link>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="text-xs text-secondary">No series attached.</div>
                      )}
                    </div>

                    <div>
                      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-secondary">
                        Analysis Cases ({selectedDetail.analysisCases?.length || 0})
                      </h2>
                      <div className="space-y-2">
                        {(selectedDetail.analysisCases || []).map((ac) => (
                          <div key={ac.id} className="rounded-lg border border-primary bg-canvas p-3 text-xs">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-primary">{ac.title}</span>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-[10px] uppercase text-secondary">{ac.status}</span>
                                <button
                                  type="button"
                                  disabled={openingReportCaseId === ac.id}
                                  onClick={() => handleOpenCasePdf(ac.id)}
                                  className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
                                >
                                  <Icon name="FileText" size={11} />
                                  <span>{openingReportCaseId === ac.id ? 'Membuka...' : 'Baca Laporan PDF'}</span>
                                </button>
                              </div>
                            </div>
                            {ac.diagnosisSummary && (
                              <p className="mt-1 text-secondary">{ac.diagnosisSummary}</p>
                            )}
                            {ac.clinicalNotes && (
                              <p className="mt-1 text-[11px] text-slate-400">{ac.clinicalNotes}</p>
                            )}
                          </div>
                        ))}
                        {(!selectedDetail.analysisCases || selectedDetail.analysisCases.length === 0) && (
                          <div className="text-xs text-secondary">No analysis cases recorded yet.</div>
                        )}
                      </div>
                    </div>

                    <div>
                      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-secondary">
                        Clinical Tags &amp; Annotations ({selectedDetail.annotations?.length || 0})
                      </h2>
                      {(selectedDetail.annotations || []).length > 0 ? (
                        <div className="space-y-2">
                          {selectedDetail.annotations.map((ann) => {
                            const meta = ann.metadata || {};
                            const tooth = meta.tooth_number || meta.toothNumber || meta.tooth || '';
                            const findingType = meta.finding_type || meta.findingType || '';
                            const severity = meta.severity_unset ? '' : meta.severity || '';
                            const surface = meta.surface || '';
                            const clinicalNotes = meta.clinical_notes || meta.clinicalNotes || meta.notes || meta.description || '';
                            const titleText = meta.summary || ann.label || meta.label || (findingType ? String(findingType).replace(/_/g, ' ') : ann.annotationType);
                            return (
                              <div key={ann.id} className="rounded-lg border border-primary bg-canvas p-3 text-xs space-y-1.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0">
                                    <span
                                      className="h-2.5 w-2.5 shrink-0 rounded-full border border-white/30"
                                      style={{ backgroundColor: ann.color || '#38bdf8' }}
                                    />
                                    <span className="font-semibold text-primary truncate">{titleText}</span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                    {tooth && (
                                      <span className="rounded border border-cyan-500/40 bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-700 dark:text-cyan-200">
                                        Gigi #{tooth}
                                      </span>
                                    )}
                                    <span className="rounded border border-primary bg-surface px-1.5 py-0.5 font-mono text-[10px] uppercase text-secondary">
                                      {ann.viewerType || '2d'} · {ann.annotationType}
                                    </span>
                                  </div>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {findingType && (
                                    <span className="rounded bg-surface px-2 py-0.5 text-[10px] font-medium text-secondary">
                                      Finding: {String(findingType).replace(/_/g, ' ')}
                                    </span>
                                  )}
                                  {severity && (
                                    <span className="rounded border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-200">
                                      Severity: {severity}
                                    </span>
                                  )}
                                  {surface && (
                                    <span className="rounded bg-surface px-2 py-0.5 text-[10px] text-secondary">
                                      Surface: {surface}
                                    </span>
                                  )}
                                </div>
                                {clinicalNotes && (
                                  <p className="text-[11px] text-secondary leading-relaxed">
                                    {clinicalNotes}
                                  </p>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="text-xs text-secondary">Belum ada clinical tag / anotasi tersimpan pada studi ini.</div>
                      )}
                    </div>

                    {(selectedDetail.implantPlans || []).length > 0 && (
                      <div>
                        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-secondary">
                          Implant &amp; Nerve Plans ({selectedDetail.implantPlans.length})
                        </h2>
                        <div className="space-y-2">
                          {selectedDetail.implantPlans.map((plan, idx) => {
                            const implants = Array.isArray(plan.implants) ? plan.implants : [];
                            const nerves = Array.isArray(plan.nerveCanals) ? plan.nerveCanals : [];
                            return (
                              <div key={`${plan.studyId}-${plan.seriesUid}-${idx}`} className="rounded-lg border border-primary bg-canvas p-3 text-xs space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-primary">Series {(selectedDetail.series || []).find((series) => Number(series.studyId) === Number(plan.studyId) && series.seriesUid === plan.seriesUid)?.seriesDescription || plan.seriesUid}</span>
                                  <span className="font-mono text-[11px] text-secondary">
                                    v{plan.version} · {implants.length} implants · {nerves.length} nerve canals
                                  </span>
                                </div>
                                {implants.length > 0 && (
                                  <div className="space-y-1.5">
                                    {implants.map((imp, impIdx) => {
                                      const attachments = [];
                                      if (imp.abutmentEnabled) attachments.push(`Abutment ${imp.abutmentAngleDeg || 0}°`);
                                      if (imp.healingCapEnabled) attachments.push(`Healing Cap ${imp.healingHeightMm || 4}mm`);
                                      if (imp.scanBodyEnabled) attachments.push('Scan Body');
                                      if (imp.crownEnabled) attachments.push(`Crown (${imp.crownType || 'molar'})`);
                                      if (imp.sleeveEnabled) attachments.push('Guide Sleeve');
                                      const spaceBadge = imp.coordinateSpace === 'image-2d' ? '2D' : '3D';
                                      return (
                                        <div key={imp.id || impIdx} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-primary/60 bg-surface px-2.5 py-1.5">
                                          <div className="flex items-center gap-2">
                                            <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-cyan-700 dark:text-cyan-300">
                                              {spaceBadge}
                                            </span>
                                            <span className="font-semibold text-primary">
                                              {imp.coordinateSpace === 'image-2d'
                                                ? (imp.label || `Implan ${imp.toothNumber || impIdx + 1}`)
                                                : `#${impIdx + 1} ${imp.brand || 'Implant'} · ${imp.geometryType || 'tapered'}`}
                                            </span>
                                          </div>
                                          <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-secondary">
                                            <span className="text-primary font-semibold">
                                              Ø{Number(imp.diameterMm ?? imp.diameter ?? 0).toFixed(1)} × L{Number(imp.lengthMm ?? imp.length ?? 0).toFixed(1)} mm
                                            </span>
                                            {attachments.length > 0 && (
                                              <span className="text-[10px] font-sans text-sky-600 dark:text-sky-300">
                                                ({attachments.join(', ')})
                                              </span>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {Array.isArray(selectedDetail.approval.decisionHistory) && selectedDetail.approval.decisionHistory.length > 0 && (
                      <div>
                        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-secondary">
                          Submission &amp; Decision History
                        </h2>
                        <div className="space-y-1.5">
                          {selectedDetail.approval.decisionHistory.map((ev, idx) => (
                            <div key={idx} className="rounded-lg border border-primary bg-canvas px-3 py-2 text-xs">
                              <div className="flex items-center justify-between">
                                <span className="font-semibold uppercase text-primary">
                                  v{ev.version || 1} · {ev.action === 'decided' ? 'DPJP' : 'Student'} · {ev.status || ev.action}
                                </span>
                                {ev.at && (
                                  <span className="font-mono text-[10px] text-secondary">
                                    {String(ev.at).slice(0, 19).replace('T', ' ')}
                                  </span>
                                )}
                              </div>
                              {ev.note && <p className="mt-1 text-secondary">“{ev.note}”</p>}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {isDentist && approvalNotes(selectedDetail.approval).student && (
                      <div className="break-words text-xs text-secondary">
                        Student note · {approvalNotes(selectedDetail.approval).student}
                      </div>
                    )}
                    {isDentist ? (
                      <div className="border-t border-primary pt-3">
                        <div className="mb-2 flex items-center justify-between">
                          <label className="block text-[11px] font-medium text-secondary">
                            DPJP Review Note (Submission v{selectedDetail.approval.submissionVersion || 1})
                          </label>
                          {selectedDetail.approval.status !== 'pending' && (
                            <span className="font-mono text-[10px] uppercase text-amber-300">
                              Decision Locked ({selectedDetail.approval.status})
                            </span>
                          )}
                        </div>
                        <textarea
                          rows={2}
                          disabled={selectedDetail.approval.status !== 'pending'}
                          value={selectedDetail.approval.status === 'pending' ? decisionNote : approvalNotes(selectedDetail.approval).review}
                          onChange={(e) => setDecisionNote(e.target.value)}
                          placeholder="Optional note for the student..."
                          className="mt-1 w-full rounded-lg border border-primary bg-canvas px-3 py-2 text-xs text-primary focus:outline-none focus:ring-1 focus:ring-sky-500 disabled:opacity-50"
                        />
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            disabled={selectedDetail.approval.status !== 'pending' || submittingId === selectedDetail.approval.id}
                            onClick={() => handleDecision(selectedDetail.approval.id, 'approve')}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={selectedDetail.approval.status !== 'pending' || submittingId === selectedDetail.approval.id}
                            onClick={() => handleDecision(selectedDetail.approval.id, 'request_revision')}
                            className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
                          >
                            Request Revision
                          </button>
                          <button
                            type="button"
                            disabled={selectedDetail.approval.status !== 'pending' || submittingId === selectedDetail.approval.id}
                            onClick={() => handleDecision(selectedDetail.approval.id, 'reject')}
                            className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-40"
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="border-t border-primary pt-3">
                        {selectedDetail.approval.status === 'revision_requested' ? (
                          <div className="space-y-2.5 rounded-xl border border-sky-500/35 bg-sky-500/10 p-3.5">
                            <div className="text-xs font-semibold text-sky-300">
                              Revision Requested by DPJP — perbaiki kasus/anotasi di viewer, lalu klik Resubmit Revision di bawah.
                            </div>
                            {approvalNotes(selectedDetail.approval).review && (
                              <div className="rounded-lg border border-sky-500/25 bg-canvas px-3 py-2 text-xs text-primary">
                                <span className="font-semibold text-sky-300">Catatan DPJP: </span>
                                <span>“{approvalNotes(selectedDetail.approval).review}”</span>
                              </div>
                            )}
                            <textarea
                              rows={2}
                              value={resubmitNote}
                              onChange={(e) => setResubmitNote(e.target.value)}
                              placeholder="Describe the revisions made for DPJP..."
                              className="w-full rounded-lg border border-primary bg-canvas px-3 py-2 text-xs text-primary focus:outline-none focus:ring-1 focus:ring-sky-500"
                            />
                            <button
                              type="button"
                              disabled={submittingId === selectedDetail.approval.id}
                              onClick={() => handleResubmit(selectedDetail.approval.id)}
                              className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-40"
                            >
                              {submittingId === selectedDetail.approval.id ? 'Resubmitting…' : 'Resubmit Revision'}
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-1.5">
                            <div className="text-xs text-secondary">
                              Current status: <strong className="uppercase text-primary">{selectedDetail.approval.status}</strong> (Submission v{selectedDetail.approval.submissionVersion || 1}).
                            </div>
                            {(selectedDetail.approval.status === 'approved' || selectedDetail.approval.status === 'rejected') && (
                              <div className="inline-flex items-center gap-1.5 rounded-lg border border-primary bg-canvas px-2.5 py-1 text-[11px] font-medium text-secondary">
                                <Icon name="Lock" size={12} />
                                <span>Final Decision Locked · Riwayat keputusan tersimpan</span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </main>

      {isStudent && (
        <SubmitToDpjpModal
          isOpen={submitModalOpen}
          onClose={() => setSubmitModalOpen(false)}
          onSubmitted={async (assignment) => {
            await loadApprovals();
            if (assignment?.id) {
              await handleOpenDetail(assignment.id);
            }
          }}
        />
      )}
    </div>
  );
};

export default StudentApprovalsPage;
