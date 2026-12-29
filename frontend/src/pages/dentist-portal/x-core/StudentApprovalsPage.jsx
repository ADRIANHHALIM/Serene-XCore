import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { approvalNotes } from './utils/approvalNotes.mjs';
import Icon from '../../../components/AppIcon';
import { useAuth } from '../../../contexts/AuthContext';
import { useToast } from '../../../contexts/ToastContext';
import { isDentistUser, isStudentUser } from '../../../utils/clinicRoles';
import {
  decideStudentApproval,
  getStudentApprovalDetail,
  listDpjpApprovals,
  listStudentSupervisors,
  markStudentDecisionSeen,
  notifyApprovalsUpdated,
  resubmitStudentApproval,
} from './utils/studentApprovalsApi';
import SubmittedRadiographPreview from './components/SubmittedRadiographPreview';
import SubmitToDpjpModal from './components/SubmitToDpjpModal';
import ModalPortal from '../../../components/ui/ModalPortal';
import { buildImagingUrl } from './utils/imagingUrl';
import { aiHttp } from '../../../utils/httpClient';
import { openCaseReportPdf } from './workspace/officialReport.mjs';
import { getCachedApprovals, setCachedApprovals } from '../../../utils/portalDataCache.mjs';

const STATUS_TABS = [
  { id: 'pending', label: 'Pending Review', icon: 'Clock' },
  { id: 'revision_requested', label: 'Revision', icon: 'RotateCcw' },
  { id: 'approved', label: 'Approved', icon: 'CheckCircle' },
  { id: 'rejected', label: 'Rejected', icon: 'XCircle' },
  { id: 'all', label: 'All', icon: 'ListFilter' },
];

const statusLabel = (status) => {
  if (status === 'approved') return 'Approved';
  if (status === 'rejected') return 'Rejected';
  if (status === 'revision_requested') return 'Revision Requested';
  return 'Pending Review';
};

const statusIconName = (status) => {
  if (status === 'approved') return 'CheckCircle';
  if (status === 'rejected') return 'XCircle';
  if (status === 'revision_requested') return 'RotateCcw';
  return 'Clock';
};

const statusBadgeClass = (status) => {
  if (status === 'approved') {
    return 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400';
  }
  if (status === 'rejected') {
    return 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400';
  }
  if (status === 'revision_requested') {
    return 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300';
  }
  return 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300';
};

const avatarToneClass = (status) => {
  if (status === 'approved') {
    return {
      wrap: 'from-green-100 to-emerald-100 dark:from-green-900/30 dark:to-emerald-900/30',
      icon: 'text-green-600 dark:text-green-400',
    };
  }
  if (status === 'rejected') {
    return {
      wrap: 'from-red-100 to-rose-100 dark:from-red-900/30 dark:to-rose-900/30',
      icon: 'text-red-600 dark:text-red-400',
    };
  }
  if (status === 'revision_requested') {
    return {
      wrap: 'from-blue-100 to-indigo-100 dark:from-blue-900/30 dark:to-indigo-900/30',
      icon: 'text-blue-600 dark:text-blue-400',
    };
  }
  return {
    wrap: 'from-orange-100 to-red-100 dark:from-orange-900/30 dark:to-red-900/30',
    icon: 'text-orange-600 dark:text-orange-400',
  };
};

const StudentApprovalsPage = () => {
  const { user } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const approvalIdParam = searchParams.get('approvalId');
  const isDentist = isDentistUser(user);
  const isStudent = isStudentUser(user);
  const canAccessPage = isDentist || isStudent;

  const approvalsCacheKey = `${user?.id || 'anon'}:${isDentist ? 'dpjp' : 'student'}`;
  const cachedInitialApprovals = getCachedApprovals(approvalsCacheKey);
  const [statusFilter, setStatusFilter] = useState(isDentist ? 'pending' : 'all');
  const [searchQuery, setSearchQuery] = useState('');
  const [allApprovals, setAllApprovals] = useState(() => cachedInitialApprovals || []);
  const [loading, setLoading] = useState(() => !cachedInitialApprovals);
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
        setError('Belum ada laporan PDF yang diterbitkan untuk studi ini.');
        return;
      }
      await openCaseReportPdf(caseId, reports[0].id);
    } catch (err) {
      setError(
        err?.response?.data?.error?.message
        || err?.response?.data?.message
        || err?.message
        || 'Gagal membuka laporan PDF.',
      );
    } finally {
      setOpeningReportCaseId(null);
    }
  };

  const loadApprovals = useCallback(async ({ silent = false } = {}) => {
    if (!canAccessPage) {
      setLoading(false);
      return;
    }
    if (!silent && !getCachedApprovals(approvalsCacheKey)) {
      setLoading(true);
    }
    setError(null);
    try {
      if (isDentist) {
        const data = await listDpjpApprovals('all');
        const list = Array.isArray(data.approvals) ? data.approvals : [];
        setCachedApprovals(approvalsCacheKey, list);
        setAllApprovals(list);
      } else {
        const items = await listStudentSupervisors();
        const list = Array.isArray(items) ? items : [];
        setCachedApprovals(approvalsCacheKey, list);
        setAllApprovals(list);
      }
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Gagal memuat daftar pengajuan.');
    } finally {
      setLoading(false);
    }
  }, [approvalsCacheKey, canAccessPage, isDentist]);

  useEffect(() => {
    loadApprovals({ silent: Boolean(getCachedApprovals(approvalsCacheKey)) });
  }, [approvalsCacheKey, loadApprovals]);

  const counts = useMemo(() => {
    let pending = 0;
    let revision = 0;
    let approved = 0;
    let rejected = 0;
    for (const item of allApprovals) {
      if (item.status === 'pending') pending += 1;
      else if (item.status === 'revision_requested') revision += 1;
      else if (item.status === 'approved') approved += 1;
      else if (item.status === 'rejected') rejected += 1;
    }
    return { pending, revision, approved, rejected, total: allApprovals.length };
  }, [allApprovals]);

  const approvals = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allApprovals.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (!q) return true;
      const hay = [
        item.studentName,
        item.studentEmail,
        item.supervisorName,
        item.supervisorEmail,
        item.patientName,
        item.studyDescription,
        item.analysisCaseTitle,
        approvalNotes(item).student,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [allApprovals, statusFilter, searchQuery]);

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
    getStudentApprovalDetail(approvalIdParam)
      .then((detail) => {
        if (current) {
          setSelectedDetail(detail);
          if (isStudent && detail?.approval) {
            markStudentDecisionSeen(user?.id, detail.approval);
          }
        }
      })
      .catch((err) => {
        if (current) {
          setError(err?.response?.data?.message || err?.message || 'Gagal memuat detail pengajuan mahasiswa.');
        }
      })
      .finally(() => {
        if (current) setDetailLoading(false);
      });
    return () => { current = false; };
  }, [approvalIdParam, canAccessPage, isStudent, user?.id]);

  const closeDetailModal = useCallback(() => {
    setSearchParams({}, { replace: true });
  }, [setSearchParams]);

  useEffect(() => {
    if (!approvalIdParam) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        closeDetailModal();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [approvalIdParam, closeDetailModal]);

  const returnParam = approvalIdParam ? `&approvalId=${encodeURIComponent(approvalIdParam)}` : '';

  const handleDecision = async (approvalId, decision) => {
    setSubmittingId(approvalId);
    setError(null);
    try {
      await decideStudentApproval(approvalId, decision, decisionNote);
      if (decision === 'approve') {
        toast?.success?.('Pengajuan mahasiswa berhasil disetujui.');
      } else if (decision === 'request_revision') {
        toast?.info?.('Permintaan revisi telah dikirim ke mahasiswa.');
      } else {
        toast?.info?.('Pengajuan mahasiswa telah ditolak.');
      }
      await loadApprovals();
      notifyApprovalsUpdated();
      if (selectedDetail?.approval?.id === approvalId) {
        const refreshed = await getStudentApprovalDetail(approvalId);
        setSelectedDetail((current) => (current?.approval?.id === approvalId ? refreshed : current));
      }
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Gagal menyimpan keputusan evaluasi.');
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
      toast?.success?.('Revisi berhasil dikirim ulang ke DPJP.');
      await loadApprovals();
      notifyApprovalsUpdated();
      if (selectedDetail?.approval?.id === approvalId) {
        const refreshed = await getStudentApprovalDetail(approvalId);
        setSelectedDetail((current) => (current?.approval?.id === approvalId ? refreshed : current));
      }
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Gagal mengirim ulang revisi.');
    } finally {
      setSubmittingId(null);
    }
  };

  const tabBadge = (tabId) => {
    if (tabId === 'pending' && counts.pending > 0) return String(counts.pending);
    if (tabId === 'revision_requested' && counts.revision > 0) return String(counts.revision);
    return null;
  };

  return (
    <>
      <main className="flex-1 min-w-0 overflow-hidden flex flex-col">
        {/* Header Banner — SereneApps admin-page-header visual system */}
        <div className="p-4 md:p-8 pb-0">
          <section className="admin-page-header space-y-6 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 rounded-3xl p-6 md:p-8 border border-green-100 dark:border-green-800/30">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-accent">
                  {isDentist ? 'DPJP Review' : 'Academic Submissions'}
                </p>
                <h1 className="text-2xl font-bold text-primary">
                  {isDentist ? 'Student Approval' : 'My DPJP Submissions'}
                </h1>
                <p className="text-sm text-secondary max-w-2xl">
                  {isDentist
                    ? 'Tinjau pengajuan kasus mahasiswa, periksa seri radiografi dan hasil analisis dalam mode read-only, lalu setujui, minta revisi, atau tolak.'
                    : 'Pantau status evaluasi DPJP, baca catatan revisi, perbaiki analisis di viewer, dan kirim ulang pengajuan Anda.'}
                </p>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-3 flex-shrink-0">
                <div className="flex items-center gap-3">
                  <div className="whitespace-nowrap rounded-2xl border border-border/40 bg-surface px-4 py-2 text-sm text-secondary">
                    {counts.total} total kasus
                  </div>
                  <div className="whitespace-nowrap rounded-2xl border border-orange-200 bg-orange-50 dark:border-orange-800 dark:bg-orange-900/20 px-4 py-2 text-sm text-orange-600 dark:text-orange-400">
                    {isStudent && counts.revision > 0
                      ? `${counts.revision} perlu revisi`
                      : `${counts.pending} pending`}
                  </div>
                </div>

                {isStudent ? (
                  <button
                    type="button"
                    onClick={() => setSubmitModalOpen(true)}
                    className="inline-flex min-h-[40px] whitespace-nowrap items-center gap-2 rounded-xl bg-green-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-green-700"
                  >
                    <Icon name="Send" size={16} />
                    <span>Submit Case</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setStatusFilter('pending');
                      setSearchParams({}, { replace: true });
                    }}
                    className="inline-flex min-h-[40px] whitespace-nowrap items-center gap-2 rounded-xl bg-green-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-green-700"
                  >
                    <Icon name="UserCheck" size={16} />
                    <span>Pending Review</span>
                  </button>
                )}
              </div>
            </div>

            <div className="border-t border-border/40 pt-4">
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter status pengajuan">
                {STATUS_TABS.map((tab) => {
                  const badge = tabBadge(tab.id);
                  const active = statusFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => {
                        setStatusFilter(tab.id);
                        setSearchParams({}, { replace: true });
                      }}
                      className={`flex min-h-[40px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                        active
                          ? 'bg-accent text-white shadow-sm'
                          : 'text-secondary hover:text-primary hover:bg-surface'
                      }`}
                    >
                      <Icon name={tab.icon} size={16} />
                      <span>{tab.label}</span>
                      {badge && (
                        <span
                          className={`ml-0.5 rounded-full px-2 py-0.5 text-xs font-bold text-white ${
                            tab.id === 'revision_requested' ? 'bg-blue-500' : 'bg-red-500'
                          }`}
                        >
                          {badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        </div>

        {/* Main Content Area */}
        <div className="flex-1 overflow-y-auto px-4 md:px-8 pt-6 pb-8 space-y-6 bg-background theme-transition">
          {!canAccessPage && (
            <div className="rounded-2xl border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-900/20 p-5 text-sm text-orange-700 dark:text-orange-300">
              Halaman ini hanya dapat diakses oleh akun Dokter Gigi (DPJP) atau Mahasiswa.
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-2xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-4 text-sm font-medium text-red-700 dark:text-red-300 flex items-center justify-between gap-3"
            >
              <span>{error}</span>
              <button
                type="button"
                onClick={loadApprovals}
                className="rounded-lg border border-red-200 dark:border-red-700 px-3 py-1.5 text-xs font-semibold hover:bg-red-100 dark:hover:bg-red-900/40"
              >
                Coba Lagi
              </button>
            </div>
          )}

          {canAccessPage && (
            <>
              {/* 3-Card Status Strip — matches SereneApps VerificationQueue.jsx */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-xl p-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-orange-100 dark:bg-orange-900/40 rounded-full flex items-center justify-center">
                      <Icon name="Clock" size={20} className="text-orange-600 dark:text-orange-400" />
                    </div>
                    <div>
                      <div className="text-2xl font-bold text-orange-600 dark:text-orange-400">{counts.pending}</div>
                      <div className="text-sm text-orange-600 dark:text-orange-400">Pending Review</div>
                    </div>
                  </div>
                </div>

                <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl p-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900/40 rounded-full flex items-center justify-center">
                      <Icon name="RotateCcw" size={20} className="text-blue-600 dark:text-blue-400" />
                    </div>
                    <div>
                      <div className="text-2xl font-bold text-blue-600 dark:text-blue-400">{counts.revision}</div>
                      <div className="text-sm text-blue-600 dark:text-blue-400">Revision Requested</div>
                    </div>
                  </div>
                </div>

                <div className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-800 rounded-xl p-4">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-green-100 dark:bg-green-900/40 rounded-full flex items-center justify-center">
                      <Icon name="CheckCircle" size={20} className="text-green-600 dark:text-green-400" />
                    </div>
                    <div>
                      <div className="text-2xl font-bold text-green-600 dark:text-green-400">{counts.approved}</div>
                      <div className="text-sm text-green-600 dark:text-green-400">Approved</div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Filter & Search Bar */}
              <div className="bg-surface border border-border/40 rounded-2xl p-4 md:p-5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div>
                    <h2 className="text-base font-semibold text-primary">
                      {isDentist ? 'Daftar Pengajuan Mahasiswa' : 'Riwayat Pengajuan ke DPJP'}
                    </h2>
                    <p className="text-xs text-secondary">
                      Menampilkan {approvals.length} dari {counts.total} pengajuan
                    </p>
                  </div>

                  <div className="flex items-center gap-2.5 flex-1 sm:flex-initial sm:min-w-[320px]">
                    <div className="relative flex-1">
                      <Icon
                        name="Search"
                        size={16}
                        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-secondary"
                      />
                      <input
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder={
                          isDentist
                            ? 'Cari mahasiswa, pasien, atau kasus...'
                            : 'Cari DPJP, pasien, atau studi...'
                        }
                        aria-label="Cari pengajuan"
                        className="w-full min-h-[40px] pl-9 pr-3 py-2 border border-border/40 rounded-lg bg-background text-sm text-primary placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={loadApprovals}
                      disabled={loading}
                      className="inline-flex min-h-[40px] items-center gap-1.5 px-3 py-2 text-sm text-secondary hover:text-primary border border-border/40 rounded-lg bg-background transition-colors disabled:opacity-50"
                    >
                      <Icon name="RefreshCw" size={15} className={loading ? 'animate-spin' : ''} />
                      <span className="hidden sm:inline">Refresh</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Full-Width Submission List — matches SereneApps VerificationQueue.jsx */}
              <section aria-label="Daftar pengajuan">
                <div className="bg-surface border border-border/40 rounded-2xl overflow-hidden">
                  {loading ? (
                    <div className="flex items-center justify-center py-12">
                      <div className="text-center">
                        <div className="animate-spin mb-3">
                          <Icon name="Loader2" size={36} className="text-accent mx-auto" />
                        </div>
                        <p className="text-sm text-secondary">Memuat pengajuan...</p>
                      </div>
                    </div>
                  ) : approvals.length === 0 ? (
                    <div className="p-12 text-center space-y-3">
                      <div className="w-16 h-16 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center mx-auto">
                        <Icon name="CheckCircle" size={30} className="text-green-600 dark:text-green-400" />
                      </div>
                      <h3 className="text-lg font-medium text-primary">
                        {searchQuery
                          ? 'Tidak Ada Hasil yang Cocok'
                          : statusFilter === 'pending'
                            ? 'All Caught Up!'
                            : `Belum Ada Pengajuan ${statusFilter === 'all' ? '' : statusLabel(statusFilter)}`}
                      </h3>
                      <p className="text-sm text-secondary max-w-md mx-auto">
                        {searchQuery
                          ? 'Coba ubah kata kunci pencarian atau pilih tab status lain.'
                          : isStudent
                            ? 'Kirim kasus radiografi atau CBCT pertama Anda ke DPJP pembimbing.'
                            : 'Tidak ada pengajuan mahasiswa yang menunggu peninjauan saat ini.'}
                      </p>
                      {isStudent && !searchQuery && (
                        <button
                          type="button"
                          onClick={() => setSubmitModalOpen(true)}
                          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-green-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-green-700 transition-colors"
                        >
                          <Icon name="Send" size={15} />
                          <span>Submit Case ke DPJP</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="divide-y divide-border/40">
                      {approvals.map((item) => {
                        const tone = avatarToneClass(item.status);
                        const studentNote = approvalNotes(item).student;
                        const dpjpReview = approvalNotes(item).review;
                        const openApproval = () => setSearchParams({ approvalId: String(item.id) });
                        return (
                          <div
                            key={item.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => {
                              if (window.getSelection?.()?.toString()) return;
                              openApproval();
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                openApproval();
                              }
                            }}
                            className="p-6 cursor-pointer hover:bg-surface-elevated focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent transition-colors"
                          >
                            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                              <div className="flex items-start space-x-4 flex-1 min-w-0">
                                <div className={`w-12 h-12 rounded-full bg-gradient-to-br ${tone.wrap} flex items-center justify-center flex-shrink-0`}>
                                  <Icon
                                    name={isDentist ? 'GraduationCap' : 'UserCheck'}
                                    size={22}
                                    className={tone.icon}
                                  />
                                </div>

                                <div className="flex-1 min-w-0">
                                  <div className="flex items-center gap-2.5 mb-2 flex-wrap">
                                    <h3 className="text-lg font-semibold text-primary">
                                      {isDentist ? item.studentName : `DPJP: ${item.supervisorName}`}
                                    </h3>
                                    <span
                                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${statusBadgeClass(item.status)}`}
                                    >
                                      <Icon name={statusIconName(item.status)} size={12} />
                                      {statusLabel(item.status)}
                                    </span>
                                    <span className="inline-flex items-center rounded-full border border-border/40 bg-background px-2.5 py-0.5 font-mono text-xs text-secondary">
                                      v{item.submissionVersion || 1}
                                    </span>
                                  </div>

                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm text-secondary">
                                    <div className="flex items-center gap-2 min-w-0">
                                      <Icon name="Mail" size={14} className="flex-shrink-0" />
                                      <span className="truncate">{isDentist ? item.studentEmail : item.supervisorEmail}</span>
                                    </div>
                                    {item.patientName && (
                                      <div className="flex items-center gap-2 min-w-0">
                                        <Icon name="User" size={14} className="flex-shrink-0" />
                                        <span className="truncate">
                                          Pasien: <span className="font-medium text-primary">{item.patientName}</span>
                                        </span>
                                      </div>
                                    )}
                                    {item.studyDescription && (
                                      <div className="flex items-center gap-2 min-w-0">
                                        <Icon name="FileText" size={14} className="flex-shrink-0" />
                                        <span className="truncate">
                                          Studi: <span className="font-medium text-primary">{item.studyDescription}</span>
                                        </span>
                                      </div>
                                    )}
                                    {item.analysisCaseTitle && (
                                      <div className="flex items-center gap-2 min-w-0">
                                        <Icon name="FolderOpen" size={14} className="flex-shrink-0" />
                                        <span className="truncate">
                                          Kasus: <span className="font-medium text-primary">{item.analysisCaseTitle}</span>
                                        </span>
                                      </div>
                                    )}
                                  </div>

                                  {studentNote && (
                                    <p className="mt-2.5 text-sm text-secondary break-words">
                                      Catatan mahasiswa: <span className="text-primary">“{studentNote}”</span>
                                    </p>
                                  )}
                                  {isStudent && item.status === 'revision_requested' && dpjpReview && (
                                    <p className="mt-1.5 text-sm text-blue-700 dark:text-blue-300 break-words">
                                      Catatan revisi DPJP: “{dpjpReview}”
                                    </p>
                                  )}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                                <button
                                  type="button"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    openApproval();
                                  }}
                                  className="inline-flex min-h-[44px] items-center gap-2 px-3.5 py-2 text-sm font-medium text-accent hover:bg-accent/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent rounded-lg border border-accent/25 transition-colors"
                                >
                                  <Icon name="Eye" size={16} />
                                  <span>
                                    {isDentist
                                      ? 'Inspect Read-Only'
                                      : item.status === 'revision_requested'
                                        ? 'Tinjau & Resubmit'
                                        : 'View Details'}
                                  </span>
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>

              {/* Popup Review Modal — matches SereneApps Review Modal */}
              {approvalIdParam && (
                <ModalPortal>
                  <div
                    className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5"
                    onClick={closeDetailModal}
                  >
                    <div
                      role="dialog"
                      aria-modal="true"
                      aria-label={isDentist ? 'Inspect Student Submission' : 'Detail Pengajuan ke DPJP'}
                      className="relative w-full max-w-5xl max-h-[90vh] bg-surface rounded-2xl shadow-2xl border border-border overflow-hidden flex flex-col"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="px-6 py-4 border-b border-border/40 flex items-center justify-between gap-3 flex-shrink-0">
                        <div className="flex items-center gap-3 flex-wrap min-w-0">
                          <h2 className="text-lg font-semibold text-primary truncate">
                            {isDentist ? 'Review Student Submission' : 'Detail Pengajuan ke DPJP'}
                          </h2>
                          {selectedDetail?.approval && (
                            <>
                              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${statusBadgeClass(selectedDetail.approval.status)}`}>
                                <Icon name={statusIconName(selectedDetail.approval.status)} size={12} />
                                {statusLabel(selectedDetail.approval.status)}
                              </span>
                              <span className="rounded-full border border-border/40 bg-background px-2.5 py-0.5 font-mono text-xs text-secondary">
                                v{selectedDetail.approval.submissionVersion || 1}
                              </span>
                            </>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={closeDetailModal}
                          aria-label="Tutup popup detail"
                          className="p-2 hover:bg-surface-elevated rounded-full transition-colors flex-shrink-0"
                        >
                          <Icon name="X" size={20} className="text-secondary" />
                        </button>
                      </div>

                      <div className="flex-1 overflow-y-auto p-5 md:p-6">
                        {detailLoading ? (
                          <div className="py-16 text-center">
                            <div className="animate-spin mb-3">
                              <Icon name="Loader2" size={40} className="text-accent mx-auto" />
                            </div>
                            <p className="text-sm text-secondary">Memuat detail pengajuan...</p>
                          </div>
                        ) : !selectedDetail ? (
                          <div className="py-12 text-center space-y-2">
                            <p className="text-sm text-secondary">Detail pengajuan tidak ditemukan.</p>
                            <button
                              type="button"
                              onClick={closeDetailModal}
                              className="inline-flex min-h-[38px] items-center rounded-lg border border-border/40 px-4 py-2 text-xs font-medium text-primary hover:bg-surface-elevated"
                            >
                              Tutup
                            </button>
                          </div>
                        ) : (
                          <div className="space-y-6">
                            {isDentist && (
                              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-200 dark:border-orange-800 bg-orange-50 dark:bg-orange-900/20 px-4 py-2.5 text-xs font-semibold text-orange-800 dark:text-orange-300">
                                <span className="inline-flex items-center gap-2">
                                  <Icon name="Lock" size={14} />
                                  Read-Only · Student Submission
                                </span>
                                <span className="font-mono text-[11px] uppercase">
                                  Edit / Save / Delete Disabled for DPJP
                                </span>
                              </div>
                            )}

                            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                              <div className="rounded-xl border border-border/40 bg-surface-elevated p-4 space-y-1">
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-secondary">
                                  {isDentist ? 'Mahasiswa Pengaju' : 'DPJP Pembimbing'}
                                </div>
                                <div className="text-base font-semibold text-primary">
                                  {isDentist ? selectedDetail.approval.studentName : selectedDetail.approval.supervisorName}
                                </div>
                                <div className="text-xs text-secondary">
                                  {isDentist ? selectedDetail.approval.studentEmail : selectedDetail.approval.supervisorEmail}
                                </div>
                                {selectedDetail.approval.patientName && (
                                  <div className="pt-1 text-xs text-secondary">
                                    Pasien: <span className="font-medium text-primary">{selectedDetail.approval.patientName}</span>
                                  </div>
                                )}
                              </div>

                              <div className="rounded-xl border border-border/40 bg-surface-elevated p-4 space-y-2">
                                <div className="text-[11px] font-semibold uppercase tracking-wide text-secondary">
                                  Status &amp; Versi Pengajuan
                                </div>
                                <div className="flex items-center gap-2 flex-wrap">
                                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium ${statusBadgeClass(selectedDetail.approval.status)}`}>
                                    <Icon name={statusIconName(selectedDetail.approval.status)} size={12} />
                                    {statusLabel(selectedDetail.approval.status)}
                                  </span>
                                  <span className="rounded-full border border-border/40 bg-surface px-2.5 py-0.5 font-mono text-xs text-secondary">
                                    v{selectedDetail.approval.submissionVersion || 1}
                                  </span>
                                </div>
                                {approvalNotes(selectedDetail.approval).submittedAt && (
                                  <div className="font-mono text-[11px] text-secondary">
                                    Dikirim: {String(approvalNotes(selectedDetail.approval).submittedAt).slice(0, 19).replace('T', ' ')}
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Submitted Case Gallery & Series */}
                            <div className="space-y-3 border-t border-border/40 pt-5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <h3 className="text-sm font-semibold text-primary">
                                  Submitted Case Gallery &amp; Series ({selectedDetail.series?.length || 0})
                                </h3>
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
                                          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-accent-hover"
                                        >
                                          <Icon name="FolderOpen" size={14} />
                                          <span>
                                            {openReadOnly
                                              ? `Open Viewer (Read-Only): ${st.studyDescription || st.studyUid}`
                                              : selectedDetail.approval.status === 'revision_requested'
                                                ? `Perbaiki di Viewer: ${st.studyDescription || st.studyUid}`
                                                : `Open Viewer: ${st.studyDescription || st.studyUid}`}
                                          </span>
                                        </Link>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>

                              {(selectedDetail.series || []).length > 0 ? (
                                <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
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
                                      (a) => Number(a.studyId) === Number(studyId) && a.seriesUid === ser.seriesUid,
                                    );
                                    const seriesPlan = (selectedDetail.implantPlans || []).find(
                                      (p) => Number(p.studyId) === Number(studyId) && p.seriesUid === ser.seriesUid,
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
                                        className="overflow-hidden rounded-2xl border border-border/40 bg-surface-elevated flex flex-col justify-between"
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
                                            <Icon name={is3DSeries ? 'Box' : 'Image'} size={28} className="text-slate-500" />
                                          )}
                                          <span
                                            className={`absolute left-2.5 top-2.5 rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase text-white ${
                                              is3DSeries ? 'bg-indigo-600/90' : 'bg-green-600/90'
                                            }`}
                                          >
                                            {is3DSeries ? '3D CBCT' : (ser.modality || '2D')}
                                          </span>
                                          <span className="absolute bottom-2.5 right-2.5 rounded-md bg-black/75 px-2 py-0.5 font-mono text-[10px] text-slate-200">
                                            {ser.instanceCount} {ser.instanceCount === 1 ? 'image' : 'slices'}
                                          </span>
                                        </div>

                                        <div className="p-3.5 space-y-3">
                                          <div>
                                            <div
                                              className="truncate text-sm font-semibold text-primary"
                                              title={ser.seriesDescription || ser.seriesUid}
                                            >
                                              {ser.seriesDescription || ser.seriesUid}
                                            </div>
                                            <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] font-medium">
                                              <span
                                                className={`rounded-full px-2 py-0.5 ${
                                                  seriesAnnotations.length > 0
                                                    ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300'
                                                    : 'bg-surface text-secondary border border-border/40'
                                                }`}
                                              >
                                                {seriesAnnotations.length} Tags
                                              </span>
                                              <span
                                                className={`rounded-full px-2 py-0.5 ${
                                                  seriesImplantCount > 0
                                                    ? 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300'
                                                    : 'bg-surface text-secondary border border-border/40'
                                                }`}
                                              >
                                                {seriesImplantCount} Implants
                                              </span>
                                              {seriesNerveCount > 0 && (
                                                <span className="rounded-full bg-red-100 dark:bg-red-900/30 px-2 py-0.5 text-red-700 dark:text-red-300">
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
                                                    className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-lg bg-accent px-2.5 py-1.5 text-xs font-medium text-white hover:bg-accent-hover transition-colors"
                                                  >
                                                    <Icon name="Box" size={13} />
                                                    <span>3D</span>
                                                  </Link>
                                                  <Link
                                                    to={`/x-core/workstation/${encodeURIComponent(studyId)}?seriesUid=${encodedSeries}&viewMode=slice${roParam}${returnParam}`}
                                                    className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-lg border border-border/40 bg-surface px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-surface-hover transition-colors"
                                                  >
                                                    <Icon name="SlidersHorizontal" size={13} />
                                                    <span>MPR</span>
                                                  </Link>
                                                  <Link
                                                    to={`/x-core/workstation/${encodeURIComponent(studyId)}?seriesUid=${encodedSeries}&viewMode=linked${roParam}${returnParam}`}
                                                    className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1 rounded-lg border border-border/40 bg-surface px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-surface-hover transition-colors"
                                                  >
                                                    <Icon name="LayoutGrid" size={13} />
                                                    <span>Quad</span>
                                                  </Link>
                                                </>
                                              ) : (
                                                <Link
                                                  to={`/x-core/workstation/${encodeURIComponent(studyId)}?seriesUid=${encodedSeries}&viewMode=2d${roParam}${returnParam}`}
                                                  className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-white hover:bg-accent-hover transition-colors"
                                                >
                                                  <Icon name="Eye" size={13} />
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
                                <div className="rounded-xl border border-border/40 bg-surface-elevated p-4 text-xs text-secondary">
                                  Belum ada seri radiografi terlampir.
                                </div>
                              )}
                            </div>

                            {/* Laporan Klinis (PDF) */}
                            <div className="space-y-2.5 border-t border-border/40 pt-5">
                              <h3 className="text-sm font-semibold text-primary">
                                Laporan Klinis ({selectedDetail.analysisCases?.length || 0})
                              </h3>
                              <div className="space-y-2">
                                {(selectedDetail.analysisCases || []).map((ac) => (
                                  <div key={ac.id} className="rounded-xl border border-border/40 bg-surface-elevated p-4 text-xs">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-sm font-semibold text-primary">{ac.title}</span>
                                      <div className="flex items-center gap-2">
                                        <span className="rounded-full border border-border/40 bg-surface px-2 py-0.5 font-mono text-[10px] uppercase text-secondary">
                                          {ac.status}
                                        </span>
                                        <button
                                          type="button"
                                          disabled={openingReportCaseId === ac.id}
                                          onClick={() => handleOpenCasePdf(ac.id)}
                                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-accent/25 bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent hover:bg-accent/15 disabled:opacity-50"
                                        >
                                          <Icon name="FileText" size={12} />
                                          <span>{openingReportCaseId === ac.id ? 'Membuka...' : 'Baca Laporan PDF'}</span>
                                        </button>
                                      </div>
                                    </div>
                                    {ac.diagnosisSummary && (
                                      <p className="mt-1.5 text-secondary leading-relaxed">{ac.diagnosisSummary}</p>
                                    )}
                                    {ac.clinicalNotes && (
                                      <p className="mt-1 text-xs text-muted">{ac.clinicalNotes}</p>
                                    )}
                                  </div>
                                ))}
                                {(!selectedDetail.analysisCases || selectedDetail.analysisCases.length === 0) && (
                                  <div className="rounded-xl border border-border/40 bg-surface-elevated p-4 text-xs text-secondary">
                                    Belum ada laporan klinis tersimpan dari workstation.
                                  </div>
                                )}
                              </div>
                            </div>

                            {/* Clinical Tags & Annotations */}
                            <div className="space-y-2.5 border-t border-border/40 pt-5">
                              <h3 className="text-sm font-semibold text-primary">
                                Clinical Tags &amp; Annotations ({selectedDetail.annotations?.length || 0})
                              </h3>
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
                                      <div key={ann.id} className="rounded-xl border border-border/40 bg-surface-elevated p-3.5 text-xs space-y-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <div className="flex items-center gap-2 min-w-0">
                                            <span
                                              className="h-2.5 w-2.5 shrink-0 rounded-full border border-border/50"
                                              style={{ backgroundColor: ann.color || '#38bdf8' }}
                                            />
                                            <span className="font-semibold text-primary truncate">{titleText}</span>
                                          </div>
                                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                                            {tooth && (
                                              <span className="rounded-full bg-blue-100 dark:bg-blue-900/30 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-blue-300">
                                                Gigi #{tooth}
                                              </span>
                                            )}
                                            <span className="rounded-full border border-border/40 bg-surface px-2 py-0.5 font-mono text-[10px] uppercase text-secondary">
                                              {ann.viewerType || '2d'} · {ann.annotationType}
                                            </span>
                                          </div>
                                        </div>
                                        <div className="flex flex-wrap gap-1.5">
                                          {findingType && (
                                            <span className="rounded bg-surface border border-border/40 px-2 py-0.5 text-[11px] font-medium text-secondary">
                                              Finding: {String(findingType).replace(/_/g, ' ')}
                                            </span>
                                          )}
                                          {severity && (
                                            <span className="rounded bg-orange-100 dark:bg-orange-900/30 px-2 py-0.5 font-mono text-[11px] font-semibold text-orange-700 dark:text-orange-300">
                                              Severity: {severity}
                                            </span>
                                          )}
                                          {surface && (
                                            <span className="rounded bg-surface border border-border/40 px-2 py-0.5 text-[11px] text-secondary">
                                              Surface: {surface}
                                            </span>
                                          )}
                                        </div>
                                        {clinicalNotes && (
                                          <p className="text-xs text-secondary leading-relaxed">{clinicalNotes}</p>
                                        )}
                                      </div>
                                    );
                                  })}
                                </div>
                              ) : (
                                <div className="rounded-xl border border-border/40 bg-surface-elevated p-4 text-xs text-secondary">
                                  Belum ada clinical tag atau anotasi tersimpan pada studi ini.
                                </div>
                              )}
                            </div>

                            {/* Implant & Nerve Plans */}
                            {(selectedDetail.implantPlans || []).length > 0 && (
                              <div className="space-y-2.5 border-t border-border/40 pt-5">
                                <h3 className="text-sm font-semibold text-primary">
                                  Implant &amp; Nerve Plans ({selectedDetail.implantPlans.length})
                                </h3>
                                <div className="space-y-2">
                                  {selectedDetail.implantPlans.map((plan, idx) => {
                                    const implants = Array.isArray(plan.implants) ? plan.implants : [];
                                    const nerves = Array.isArray(plan.nerveCanals) ? plan.nerveCanals : [];
                                    return (
                                      <div key={`${plan.studyId}-${plan.seriesUid}-${idx}`} className="rounded-xl border border-border/40 bg-surface-elevated p-3.5 text-xs space-y-2">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <span className="font-semibold text-primary">
                                            Series {(selectedDetail.series || []).find((series) => Number(series.studyId) === Number(plan.studyId) && series.seriesUid === plan.seriesUid)?.seriesDescription || plan.seriesUid}
                                          </span>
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
                                                <div key={imp.id || impIdx} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/40 bg-surface px-3 py-2">
                                                  <div className="flex items-center gap-2">
                                                    <span className="rounded-full bg-purple-100 dark:bg-purple-900/30 px-2 py-0.5 font-mono text-[10px] font-bold text-purple-700 dark:text-purple-300">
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
                                                      <span className="text-[11px] font-sans text-accent">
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

                            {/* Decision History */}
                            {Array.isArray(selectedDetail.approval.decisionHistory) && selectedDetail.approval.decisionHistory.length > 0 && (
                              <div className="space-y-2.5 border-t border-border/40 pt-5">
                                <h3 className="text-sm font-semibold text-primary">
                                  Submission &amp; Decision History
                                </h3>
                                <div className="space-y-2">
                                  {selectedDetail.approval.decisionHistory.map((ev, idx) => (
                                    <div key={idx} className="rounded-xl border border-border/40 bg-surface-elevated px-4 py-3 text-xs">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="font-semibold uppercase text-primary">
                                          v{ev.version || 1} · {ev.action === 'decided' ? 'DPJP' : 'Student'} · {ev.status || ev.action}
                                        </span>
                                        {ev.at && (
                                          <span className="font-mono text-[11px] text-secondary">
                                            {String(ev.at).slice(0, 19).replace('T', ' ')}
                                          </span>
                                        )}
                                      </div>
                                      {ev.note && <p className="mt-1.5 text-secondary">“{ev.note}”</p>}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}

                            {isDentist && approvalNotes(selectedDetail.approval).student && (
                              <div className="rounded-xl border border-border/40 bg-surface-elevated px-4 py-3 text-xs text-secondary break-words">
                                <span className="font-semibold text-primary">Catatan Mahasiswa: </span>
                                <span>“{approvalNotes(selectedDetail.approval).student}”</span>
                              </div>
                            )}

                            {/* Decision / Revision Controls */}
                            {isDentist ? (
                              <div className="border-t border-border/40 pt-5 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label htmlFor="dpjp-review-note" className="block text-sm font-semibold text-primary">
                                    DPJP Review Note (Submission v{selectedDetail.approval.submissionVersion || 1})
                                  </label>
                                  {selectedDetail.approval.status !== 'pending' && (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 dark:bg-orange-900/30 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-orange-700 dark:text-orange-300">
                                      <Icon name="Lock" size={11} />
                                      Decision Locked ({selectedDetail.approval.status})
                                    </span>
                                  )}
                                </div>
                                <textarea
                                  id="dpjp-review-note"
                                  rows={3}
                                  disabled={selectedDetail.approval.status !== 'pending'}
                                  value={selectedDetail.approval.status === 'pending' ? decisionNote : approvalNotes(selectedDetail.approval).review}
                                  onChange={(e) => setDecisionNote(e.target.value)}
                                  placeholder="Tambahkan catatan evaluasi atau instruksi revisi untuk mahasiswa..."
                                  className="w-full rounded-xl border border-border/40 bg-background px-3.5 py-2.5 text-sm text-primary placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent disabled:opacity-60"
                                />
                                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                                  <button
                                    type="button"
                                    onClick={closeDetailModal}
                                    className="min-h-[40px] px-5 py-2 bg-surface-elevated hover:bg-surface-hover text-secondary rounded-xl text-sm font-medium transition-colors"
                                  >
                                    Tutup
                                  </button>
                                  <div className="flex flex-wrap items-center gap-2.5">
                                    <button
                                      type="button"
                                      disabled={selectedDetail.approval.status !== 'pending' || submittingId === selectedDetail.approval.id}
                                      onClick={() => handleDecision(selectedDetail.approval.id, 'reject')}
                                      className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 transition-colors disabled:opacity-40"
                                    >
                                      <Icon name="XCircle" size={16} />
                                      <span>Reject</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={selectedDetail.approval.status !== 'pending' || submittingId === selectedDetail.approval.id}
                                      onClick={() => handleDecision(selectedDetail.approval.id, 'request_revision')}
                                      className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-40"
                                    >
                                      <Icon name="RotateCcw" size={16} />
                                      <span>Request Revision</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={selectedDetail.approval.status !== 'pending' || submittingId === selectedDetail.approval.id}
                                      onClick={() => handleDecision(selectedDetail.approval.id, 'approve')}
                                      className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-medium text-white hover:bg-green-700 transition-colors disabled:opacity-40"
                                    >
                                      <Icon name="CheckCircle" size={16} />
                                      <span>Approve</span>
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <div className="border-t border-border/40 pt-5 space-y-4">
                                {selectedDetail.approval.status === 'revision_requested' ? (
                                  <div className="space-y-3 rounded-2xl border border-blue-200 dark:border-blue-800 bg-blue-50 dark:bg-blue-900/20 p-4">
                                    <div className="text-sm font-semibold text-blue-800 dark:text-blue-300">
                                      Revision Requested oleh DPJP — perbaiki kasus/anotasi di viewer, lalu klik Resubmit Revision di bawah.
                                    </div>
                                    {approvalNotes(selectedDetail.approval).review && (
                                      <div className="rounded-xl border border-blue-200 dark:border-blue-800 bg-surface px-3.5 py-2.5 text-sm text-primary">
                                        <span className="font-semibold text-blue-700 dark:text-blue-300">Catatan DPJP: </span>
                                        <span>“{approvalNotes(selectedDetail.approval).review}”</span>
                                      </div>
                                    )}
                                    <textarea
                                      rows={3}
                                      value={resubmitNote}
                                      onChange={(e) => setResubmitNote(e.target.value)}
                                      placeholder="Jelaskan perbaikan yang telah Anda lakukan untuk DPJP..."
                                      className="w-full rounded-xl border border-border/40 bg-background px-3.5 py-2.5 text-sm text-primary placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent"
                                    />
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                      <button
                                        type="button"
                                        onClick={closeDetailModal}
                                        className="min-h-[40px] px-5 py-2 bg-surface hover:bg-surface-hover text-secondary rounded-xl text-sm font-medium transition-colors"
                                      >
                                        Tutup
                                      </button>
                                      <button
                                        type="button"
                                        disabled={submittingId === selectedDetail.approval.id}
                                        onClick={() => handleResubmit(selectedDetail.approval.id)}
                                        className="inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-40"
                                      >
                                        <Icon name="Send" size={15} />
                                        <span>{submittingId === selectedDetail.approval.id ? 'Mengirim ulang...' : 'Resubmit Revision'}</span>
                                      </button>
                                    </div>
                                  </div>
                                ) : (
                                  <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex flex-wrap items-center gap-2.5 text-xs text-secondary">
                                      <span>
                                        Status saat ini:{' '}
                                        <strong className="uppercase text-primary">{statusLabel(selectedDetail.approval.status)}</strong>{' '}
                                        (Submission v{selectedDetail.approval.submissionVersion || 1})
                                      </span>
                                      {(selectedDetail.approval.status === 'approved' || selectedDetail.approval.status === 'rejected') && (
                                        <span className="inline-flex items-center gap-1.5 rounded-full border border-border/40 bg-surface-elevated px-2.5 py-1 text-[11px] font-medium text-secondary">
                                          <Icon name="Lock" size={12} />
                                          <span>Final Decision Locked</span>
                                        </span>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={closeDetailModal}
                                      className="min-h-[40px] px-5 py-2 bg-surface-elevated hover:bg-surface-hover text-secondary rounded-xl text-sm font-medium transition-colors"
                                    >
                                      Tutup
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </ModalPortal>
              )}
            </>
          )}
        </div>
      </main>

      {isStudent && (
        <SubmitToDpjpModal
          isOpen={submitModalOpen}
          onClose={() => setSubmitModalOpen(false)}
          onSubmitted={async (assignment) => {
            await loadApprovals();
            notifyApprovalsUpdated();
            if (assignment?.id) {
              setSearchParams({ approvalId: String(assignment.id) });
            }
          }}
        />
      )}
    </>
  );
};

export default StudentApprovalsPage;
