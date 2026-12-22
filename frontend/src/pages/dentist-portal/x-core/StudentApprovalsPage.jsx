import React, { useCallback, useEffect, useState } from 'react';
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

const STATUS_TABS = [
  { id: 'pending', label: 'Pending' },
  { id: 'revision_requested', label: 'Revision' },
  { id: 'approved', label: 'Approved' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'all', label: 'All' },
];

const statusBadgeClass = (status) => {
  if (status === 'approved') return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40';
  if (status === 'rejected') return 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/40';
  if (status === 'revision_requested') return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40';
  return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40';
};

const StudentApprovalsPage = () => {
  const { user } = useAuth();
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

  const handleOpenDetail = async (approvalId) => {
    setDetailLoading(true);
    setError(null);
    try {
      const detail = await getStudentApprovalDetail(approvalId);
      setSelectedDetail(detail);
      setDecisionNote(detail?.approval?.note || '');
      setResubmitNote('');
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Failed to load student submission detail');
    } finally {
      setDetailLoading(false);
    }
  };

  const handleDecision = async (approvalId, decision) => {
    setSubmittingId(approvalId);
    setError(null);
    try {
      await decideStudentApproval(approvalId, decision, decisionNote);
      await loadApprovals();
      if (selectedDetail?.approval?.id === approvalId) {
        const refreshed = await getStudentApprovalDetail(approvalId);
        setSelectedDetail(refreshed);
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
        setSelectedDetail(refreshed);
      }
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Failed to resubmit revision');
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <div className="flex min-h-screen bg-canvas text-primary">
      <SideBar />
      <main className="flex-1 min-w-0 p-4 md:p-6">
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
                {STATUS_TABS.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setStatusFilter(tab.id)}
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
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
              <section className="space-y-3 lg:col-span-5">
                {loading ? (
                  <div className="rounded-xl border border-primary bg-surface-elevated p-6 text-center text-xs text-secondary">
                    Loading submissions...
                  </div>
                ) : approvals.length === 0 ? (
                  <div className="rounded-xl border border-primary bg-surface-elevated p-6 text-center text-xs text-secondary">
                    No {statusFilter === 'all' ? '' : statusFilter} submissions found.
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
                            {item.status}
                          </span>
                        </div>

                        <div className="mt-2.5 space-y-1 text-xs text-secondary">
                          {item.patientName && <div>Patient: <span className="text-primary">{item.patientName}</span></div>}
                          {item.studyDescription && <div>Study: <span className="text-primary">{item.studyDescription}</span></div>}
                          {item.analysisCaseTitle && <div>Case: <span className="text-primary">{item.analysisCaseTitle}</span></div>}
                          {item.note && <div className="italic text-slate-400">“{item.note}”</div>}
                        </div>

                        <div className="mt-3 flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleOpenDetail(item.id)}
                            className="rounded-lg border border-primary bg-canvas px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-slate-800"
                          >
                            {isDentist ? 'Inspect Read-Only' : 'View Details'}
                          </button>
                          {isDentist && item.status === 'pending' && (
                            <>
                              <button
                                type="button"
                                disabled={submittingId === item.id}
                                onClick={() => handleDecision(item.id, 'approve')}
                                className="rounded-lg bg-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                              >
                                Approve
                              </button>
                              <button
                                type="button"
                                disabled={submittingId === item.id}
                                onClick={() => handleDecision(item.id, 'reject')}
                                className="rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                              >
                                Reject
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </section>

              <section className="lg:col-span-7">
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
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-200">
                        <span className="inline-flex items-center gap-1.5">
                          <Icon name="Lock" size={14} />
                          Read-Only · Student Submission
                        </span>
                        <span className="font-mono text-[10px] uppercase">
                          Edit / Save / Delete Disabled for DPJP
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3 text-xs">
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
                      </div>
                      <div className="rounded-lg border border-primary bg-canvas p-3">
                        <div className="text-[10px] uppercase text-secondary">Status · Version</div>
                        <div className="mt-1 flex items-center gap-2">
                          <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold uppercase ${statusBadgeClass(selectedDetail.approval.status)}`}>
                            {selectedDetail.approval.status}
                          </span>
                          <span className="font-mono text-[11px] text-secondary">
                            v{selectedDetail.approval.submissionVersion || 1}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div>
                      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-secondary">
                        Studies &amp; Series ({selectedDetail.series?.length || 0})
                      </h2>
                      {(selectedDetail.studies || []).length > 0 && (
                        <div className="mb-2 flex flex-wrap gap-2">
                          {selectedDetail.studies.map((st) => (
                            <a
                              key={st.id}
                              href={`/?studyId=${st.id}&readOnly=1`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/20"
                            >
                              <Icon name="ExternalLink" size={12} />
                              Open Viewer (Read-Only): {st.studyDescription || st.studyUid}
                            </a>
                          ))}
                        </div>
                      )}
                      <div className="space-y-2">
                        {(selectedDetail.series || []).map((ser) => (
                          <div key={ser.id} className="rounded-lg border border-primary bg-canvas p-3 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-primary">
                                {ser.modality || 'CBCT'} · {ser.seriesDescription || ser.seriesUid}
                              </span>
                              <span className="font-mono text-[11px] text-secondary">
                                {ser.instanceCount} slices
                              </span>
                            </div>
                          </div>
                        ))}
                        {(!selectedDetail.series || selectedDetail.series.length === 0) && (
                          <div className="text-xs text-secondary">No series attached.</div>
                        )}
                      </div>
                    </div>

                    <div>
                      <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-secondary">
                        Analysis Cases ({selectedDetail.analysisCases?.length || 0})
                      </h2>
                      <div className="space-y-2">
                        {(selectedDetail.analysisCases || []).map((ac) => (
                          <div key={ac.id} className="rounded-lg border border-primary bg-canvas p-3 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-semibold text-primary">{ac.title}</span>
                              <span className="font-mono text-[10px] uppercase text-secondary">{ac.status}</span>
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

                    {(selectedDetail.implantPlans || []).length > 0 && (
                      <div>
                        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-secondary">
                          Implant &amp; Nerve Plans ({selectedDetail.implantPlans.length})
                        </h2>
                        <div className="space-y-1.5">
                          {selectedDetail.implantPlans.map((plan, idx) => (
                            <div key={`${plan.studyId}-${plan.seriesUid}-${idx}`} className="rounded-lg border border-primary bg-canvas p-2.5 text-xs">
                              <span className="font-semibold text-primary">Series {plan.seriesUid}</span>
                              <span className="ml-2 font-mono text-[11px] text-secondary">
                                v{plan.version} · {Array.isArray(plan.implants) ? plan.implants.length : 0} implants · {Array.isArray(plan.nerveCanals) ? plan.nerveCanals.length : 0} nerve canals
                              </span>
                            </div>
                          ))}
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
                                  v{ev.version || 1} · {ev.status || ev.action}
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
                          value={decisionNote}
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
                          <div className="space-y-2.5">
                            <div className="text-xs font-semibold text-sky-300">
                              Revision Requested by DPJP — update your case/planning, then resubmit below.
                            </div>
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
                          <div className="text-xs text-secondary">
                            Current status: <strong className="uppercase text-primary">{selectedDetail.approval.status}</strong> (Submission v{selectedDetail.approval.submissionVersion || 1}).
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
    </div>
  );
};

export default StudentApprovalsPage;
