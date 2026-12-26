import React, { useMemo, useState } from 'react';
import AppIcon from '../../components/AppIcon';
import ModalPortal from '../../components/ui/ModalPortal';
import { useToast } from '../../contexts/ToastContext';
import { decideAdminRegistration } from './adminRegistrationsApi';

function formatDate(value) {
  if (!value) return '-';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '-'
    : d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatDateTime(value) {
  if (!value) return '-';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '-'
    : d.toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
}

function getAccountTypeBadge(accountType) {
  if (accountType === 'student') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-2.5 py-1 text-xs font-medium text-purple-700 dark:bg-purple-900/30 dark:text-purple-300">
        <AppIcon name="GraduationCap" size={12} />
        Mahasiswa
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2.5 py-1 text-xs font-medium text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
      <AppIcon name="User" size={12} />
      Dokter Gigi
    </span>
  );
}

export default function RegistrationVerificationQueue({
  registrations,
  loading,
  error,
  onRefresh,
}) {
  const toast = useToast();
  const [roleFilter, setRoleFilter] = useState('all');
  const [selectedUser, setSelectedUser] = useState(null);
  const [verificationAction, setVerificationAction] = useState(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const [processing, setProcessing] = useState(false);

  const pendingList = useMemo(
    () => registrations.filter((item) => item.registration_status === 'pending'),
    [registrations],
  );

  const filteredList = useMemo(
    () => pendingList.filter((item) => roleFilter === 'all' || item.account_type === roleFilter),
    [pendingList, roleFilter],
  );

  const dentistPendingCount = useMemo(
    () => filteredList.filter((item) => item.account_type === 'dentist').length,
    [filteredList],
  );

  const studentPendingCount = useMemo(
    () => filteredList.filter((item) => item.account_type === 'student').length,
    [filteredList],
  );

  const openActionModal = (item, action) => {
    setSelectedUser(item);
    setVerificationAction(action);
    setRejectionReason('');
  };

  const closeModals = () => {
    if (processing) return;
    setSelectedUser(null);
    setVerificationAction(null);
    setRejectionReason('');
  };

  const submitVerification = async () => {
    if (!selectedUser || !verificationAction) return;
    if (verificationAction === 'reject' && !rejectionReason.trim()) return;

    setProcessing(true);
    try {
      await decideAdminRegistration(
        selectedUser.id,
        verificationAction,
        verificationAction === 'reject' ? rejectionReason : '',
      );

      if (verificationAction === 'approve') {
        toast?.success?.(`Akun ${selectedUser.full_name} berhasil disetujui dan diaktifkan.`);
      } else {
        toast?.info?.(`Pendaftaran ${selectedUser.full_name} telah ditolak.`);
      }

      setSelectedUser(null);
      setVerificationAction(null);
      setRejectionReason('');
      await onRefresh();
    } catch (err) {
      const msg = err?.response?.data?.error
        || err?.response?.data?.message
        || err?.message
        || 'Gagal memproses verifikasi pendaftaran.';
      toast?.error?.(msg);
    } finally {
      setProcessing(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-center">
          <div className="animate-spin mb-4">
            <AppIcon name="Loader2" size={44} className="text-accent mx-auto" />
          </div>
          <p className="text-secondary">Memuat antrean verifikasi...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-2xl p-6 text-center">
        <div className="w-16 h-16 bg-red-100 dark:bg-red-900/40 rounded-full flex items-center justify-center mx-auto mb-4">
          <AppIcon name="AlertCircle" size={32} className="text-red-600" />
        </div>
        <h3 className="text-lg font-medium text-red-800 dark:text-red-400 mb-2">Gagal Memuat Antrean</h3>
        <p className="text-red-700 dark:text-red-300 mb-4">{error}</p>
        <button
          type="button"
          onClick={onRefresh}
          className="px-6 py-3 bg-red-100 hover:bg-red-200 dark:bg-red-900/40 dark:hover:bg-red-900/60 text-red-800 dark:text-red-300 rounded-xl border border-red-200 dark:border-red-700 transition-colors"
        >
          Coba Lagi
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header and Filters — matches SereneApps VerificationQueue.jsx */}
      <div className="bg-surface border border-border/40 rounded-2xl p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-primary mb-1">Verification Queue</h2>
            <p className="text-sm text-secondary">
              Tinjau dan verifikasi pendaftaran dokter gigi (STR &amp; NIDN) serta mahasiswa (email kampus &amp; NIM)
            </p>
          </div>

          <div className="flex items-center gap-3">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              aria-label="Filter peran pendaftar"
              className="min-h-[42px] px-3 py-2 border border-border/40 rounded-lg bg-background text-sm text-primary focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent"
            >
              <option value="all">Semua Pendaftar</option>
              <option value="dentist">Dokter Gigi</option>
              <option value="student">Mahasiswa</option>
            </select>

            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex min-h-[42px] items-center gap-2 px-3 py-2 text-sm text-secondary hover:text-primary transition-colors"
            >
              <AppIcon name="RefreshCw" size={16} />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Queue Stats — exact 3-card row from SereneApps VerificationQueue.jsx */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-200 dark:border-orange-800 rounded-xl p-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-orange-100 dark:bg-orange-900/40 rounded-full flex items-center justify-center">
              <AppIcon name="Clock" size={20} className="text-orange-600 dark:text-orange-400" />
            </div>
            <div>
              <div className="text-2xl font-bold text-orange-600 dark:text-orange-400">{filteredList.length}</div>
              <div className="text-sm text-orange-600 dark:text-orange-400">Pending Review</div>
            </div>
          </div>
        </div>

        <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl p-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-blue-100 dark:bg-blue-900/40 rounded-full flex items-center justify-center">
              <AppIcon name="User" size={20} className="text-blue-600 dark:text-blue-400" />
            </div>
            <div>
              <div className="text-2xl font-bold text-blue-600 dark:text-blue-400">{dentistPendingCount}</div>
              <div className="text-sm text-blue-600 dark:text-blue-400">Dokter Gigi</div>
            </div>
          </div>
        </div>

        <div className="bg-purple-50 dark:bg-purple-900/20 border border-purple-200 dark:border-purple-800 rounded-xl p-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-purple-100 dark:bg-purple-900/40 rounded-full flex items-center justify-center">
              <AppIcon name="GraduationCap" size={20} className="text-purple-600 dark:text-purple-400" />
            </div>
            <div>
              <div className="text-2xl font-bold text-purple-600 dark:text-purple-400">{studentPendingCount}</div>
              <div className="text-sm text-purple-600 dark:text-purple-400">Mahasiswa</div>
            </div>
          </div>
        </div>
      </div>

      {/* Queue List */}
      <div className="bg-surface border border-border/40 rounded-2xl overflow-hidden">
        {filteredList.length > 0 ? (
          <div className="divide-y divide-border/40">
            {filteredList.map((item) => {
              const isStudent = item.account_type === 'student';
              return (
                <div key={item.id} className="p-6">
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                    <div className="flex items-start space-x-4 flex-1 min-w-0">
                      <div className="w-12 h-12 rounded-full bg-gradient-to-br from-orange-100 to-red-100 dark:from-orange-900/30 dark:to-red-900/30 flex items-center justify-center flex-shrink-0">
                        <AppIcon
                          name={isStudent ? 'GraduationCap' : 'UserCheck'}
                          size={22}
                          className="text-orange-600 dark:text-orange-400"
                        />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2.5 mb-2 flex-wrap">
                          <h3 className="text-lg font-semibold text-primary">{item.full_name}</h3>
                          {getAccountTypeBadge(item.account_type)}
                          <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2.5 py-1 text-xs font-medium text-orange-700 dark:bg-orange-900/30 dark:text-orange-300">
                            <AppIcon name="Clock" size={12} />
                            Pending Review
                          </span>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm text-secondary mb-3">
                          <div className="flex items-center gap-2 min-w-0">
                            <AppIcon name="Mail" size={14} className="flex-shrink-0" />
                            <span className="truncate">{item.email}</span>
                          </div>

                          {isStudent ? (
                            <>
                              <div className="flex items-center gap-2">
                                <AppIcon name="CreditCard" size={14} className="flex-shrink-0" />
                                <span className="font-mono text-primary">NIM: {item.nim || '-'}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <AppIcon name="Building" size={14} className="flex-shrink-0" />
                                <span>Email Kampus Terverifikasi</span>
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="flex items-center gap-2">
                                <AppIcon name="FileText" size={14} className="flex-shrink-0" />
                                <span className="font-mono text-primary">STR: {item.str_number || '-'}</span>
                              </div>
                              <div className="flex items-center gap-2">
                                <AppIcon name="Award" size={14} className="flex-shrink-0" />
                                <span className={item.nidn ? 'font-mono text-primary' : ''}>
                                  NIDN: {item.nidn || 'Tidak diisi (Opsional)'}
                                </span>
                              </div>
                            </>
                          )}

                          <div className="flex items-center gap-2">
                            <AppIcon name="Calendar" size={14} className="flex-shrink-0" />
                            <span>Daftar {formatDate(item.created_at)}</span>
                          </div>
                        </div>

                        {/* Credential verification status chips */}
                        <div className="flex flex-wrap gap-2">
                          {isStudent ? (
                            <>
                              <span className="inline-flex items-center gap-1 text-xs bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 px-2.5 py-1 rounded">
                                <AppIcon name="FileCheck" size={12} />
                                Email Kampus
                              </span>
                              <span className="inline-flex items-center gap-1 text-xs bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 px-2.5 py-1 rounded">
                                <AppIcon name="FileCheck" size={12} />
                                NIM Tercantum
                              </span>
                            </>
                          ) : (
                            <>
                              <span className="inline-flex items-center gap-1 text-xs bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 px-2.5 py-1 rounded">
                                <AppIcon name="FileCheck" size={12} />
                                Nomor STR
                              </span>
                              {item.nidn && (
                                <span className="inline-flex items-center gap-1 text-xs bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 px-2.5 py-1 rounded">
                                  <AppIcon name="FileCheck" size={12} />
                                  NIDN Tercantum
                                </span>
                              )}
                            </>
                          )}
                          {item.privacy_acknowledged_at && (
                            <span className="inline-flex items-center gap-1 text-xs bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 px-2.5 py-1 rounded">
                              <AppIcon name="ShieldCheck" size={12} />
                              Privasi Disetujui
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Action Buttons — matches SereneApps VerificationQueue.jsx */}
                    <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setVerificationAction(null);
                          setSelectedUser(item);
                        }}
                        className="inline-flex min-h-[40px] items-center gap-2 px-3 py-2 text-sm font-medium text-accent hover:bg-accent/10 rounded-lg border border-accent/20 transition-colors"
                      >
                        <AppIcon name="Eye" size={16} />
                        Review
                      </button>
                      <button
                        type="button"
                        onClick={() => openActionModal(item, 'approve')}
                        className="inline-flex min-h-[40px] items-center gap-2 px-3 py-2 text-sm font-medium text-green-600 dark:text-green-400 hover:bg-green-50 dark:hover:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800 transition-colors"
                      >
                        <AppIcon name="CheckCircle" size={16} />
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={() => openActionModal(item, 'reject')}
                        className="inline-flex min-h-[40px] items-center gap-2 px-3 py-2 text-sm font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg border border-red-200 dark:border-red-800 transition-colors"
                      >
                        <AppIcon name="XCircle" size={16} />
                        Reject
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-12 text-center">
            <div className="w-16 h-16 bg-green-100 dark:bg-green-900/30 rounded-full flex items-center justify-center mx-auto mb-4">
              <AppIcon name="CheckCircle" size={32} className="text-green-600" />
            </div>
            <h3 className="text-lg font-medium text-primary mb-2">All Caught Up!</h3>
            <p className="text-secondary">Tidak ada pendaftaran akun yang menunggu verifikasi saat ini.</p>
          </div>
        )}
      </div>

      {/* Approve / Reject Confirmation Modal — matches SereneApps VerificationQueue.jsx */}
      {verificationAction && selectedUser && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={closeModals}
          >
            <div
              className="relative w-full max-w-md bg-surface rounded-2xl shadow-2xl border border-border"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 border-b border-border/40">
                <div className="flex items-center justify-between">
                  <h2 className="text-xl font-semibold text-primary">
                    {verificationAction === 'approve' ? 'Approve Account' : 'Reject Account'}
                  </h2>
                  <button
                    type="button"
                    onClick={closeModals}
                    aria-label="Tutup modal"
                    className="p-2 hover:bg-surface-elevated rounded-full transition-colors"
                  >
                    <AppIcon name="X" size={20} className="text-secondary" />
                  </button>
                </div>
              </div>

              <div className="p-6">
                <div className="mb-4">
                  <p className="text-secondary mb-3">
                    {verificationAction === 'approve'
                      ? `Apakah Anda yakin ingin menyetujui dan mengaktifkan akun ${selectedUser.full_name}?`
                      : `Apakah Anda yakin ingin menolak pendaftaran ${selectedUser.full_name}?`}
                  </p>
                  <div className="rounded-xl border border-border/40 bg-surface-elevated p-3.5 text-sm text-secondary space-y-1">
                    <p>
                      <strong className="text-primary">Email:</strong> {selectedUser.email}
                    </p>
                    <p>
                      <strong className="text-primary">Peran:</strong>{' '}
                      {selectedUser.account_type === 'student' ? 'Mahasiswa' : 'Dokter Gigi'}
                    </p>
                    {selectedUser.account_type === 'student' ? (
                      <p>
                        <strong className="text-primary">NIM:</strong>{' '}
                        <span className="font-mono">{selectedUser.nim || '-'}</span>
                      </p>
                    ) : (
                      <>
                        <p>
                          <strong className="text-primary">Nomor STR:</strong>{' '}
                          <span className="font-mono">{selectedUser.str_number || '-'}</span>
                        </p>
                        {selectedUser.nidn && (
                          <p>
                            <strong className="text-primary">NIDN:</strong>{' '}
                            <span className="font-mono">{selectedUser.nidn}</span>
                          </p>
                        )}
                      </>
                    )}
                  </div>
                </div>

                {verificationAction === 'reject' && (
                  <div className="mb-4">
                    <label
                      htmlFor="admin-rejection-reason"
                      className="block text-sm font-medium text-secondary mb-2"
                    >
                      Alasan Penolakan *
                    </label>
                    <textarea
                      id="admin-rejection-reason"
                      value={rejectionReason}
                      onChange={(e) => setRejectionReason(e.target.value)}
                      placeholder="Berikan alasan penolakan yang jelas untuk pendaftar..."
                      rows={3}
                      maxLength={500}
                      className="w-full px-3 py-2 border border-border/40 rounded-lg bg-background text-sm text-primary placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent resize-none"
                      required
                    />
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={closeModals}
                    className="flex-1 min-h-[42px] px-4 py-2 text-sm font-medium text-secondary border border-border/40 rounded-lg hover:bg-surface-elevated transition-colors"
                    disabled={processing}
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={submitVerification}
                    disabled={processing || (verificationAction === 'reject' && !rejectionReason.trim())}
                    className={`flex-1 min-h-[42px] px-4 py-2 text-sm font-medium text-white rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      verificationAction === 'approve'
                        ? 'bg-green-600 hover:bg-green-700'
                        : 'bg-red-600 hover:bg-red-700'
                    }`}
                  >
                    {processing ? (
                      <span className="inline-flex items-center justify-center gap-2">
                        <AppIcon name="Loader2" size={16} className="animate-spin" />
                        Memproses...
                      </span>
                    ) : verificationAction === 'approve' ? (
                      'Approve Account'
                    ) : (
                      'Reject Account'
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}

      {/* Detailed Review Modal — matches SereneApps VerificationQueue.jsx */}
      {selectedUser && !verificationAction && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setSelectedUser(null)}
          >
            <div
              className="relative w-full max-w-4xl max-h-[90vh] bg-surface rounded-2xl shadow-2xl border border-border overflow-y-auto flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 border-b border-border/40">
                <div className="flex items-center justify-between">
                  <h2 className="text-xl font-semibold text-primary">Review Account Application</h2>
                  <button
                    type="button"
                    onClick={() => setSelectedUser(null)}
                    aria-label="Tutup detail"
                    className="p-2 hover:bg-surface-elevated rounded-full transition-colors"
                  >
                    <AppIcon name="X" size={20} className="text-secondary" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-6 space-y-6">
                <div className="flex items-start gap-5">
                  <div className="relative flex-shrink-0">
                    <div className="w-20 h-20 rounded-2xl bg-accent/10 flex items-center justify-center border-2 border-border/20">
                      <AppIcon
                        name={selectedUser.account_type === 'student' ? 'GraduationCap' : 'UserCheck'}
                        size={36}
                        className="text-accent"
                      />
                    </div>
                    <div className="absolute -top-1 -right-1 w-7 h-7 bg-orange-500 rounded-full flex items-center justify-center">
                      <AppIcon name="Clock" size={14} className="text-white" />
                    </div>
                  </div>

                  <div className="flex-1 space-y-2 min-w-0">
                    <div className="flex items-center gap-3 flex-wrap">
                      <h3 className="text-2xl font-bold text-primary">{selectedUser.full_name}</h3>
                      <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2.5 py-1 text-xs font-medium text-orange-700 dark:bg-orange-900/30 dark:text-orange-300">
                        <AppIcon name="Clock" size={12} />
                        Pending Review
                      </span>
                      {getAccountTypeBadge(selectedUser.account_type)}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-sm text-secondary">
                      <div className="flex items-center gap-2">
                        <AppIcon name="Mail" size={15} />
                        <span className="truncate">{selectedUser.email}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <AppIcon name="Calendar" size={15} />
                        <span>Daftar {formatDateTime(selectedUser.created_at)}</span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 border-t border-border/40 pt-6">
                  <div className="space-y-4">
                    <h4 className="text-base font-semibold text-primary">Data Kredensial Pendaftaran</h4>
                    <div className="space-y-3 text-sm">
                      <div className="flex justify-between gap-4">
                        <span className="text-secondary">Jenis Akun:</span>
                        <span className="text-primary font-medium">
                          {selectedUser.account_type === 'student' ? 'Mahasiswa Kedokteran Gigi' : 'Dokter Gigi'}
                        </span>
                      </div>
                      {selectedUser.account_type === 'student' ? (
                        <>
                          <div className="flex justify-between gap-4">
                            <span className="text-secondary">NIM (Wajib):</span>
                            <span className="font-mono text-primary font-semibold">{selectedUser.nim || '-'}</span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-secondary">Email Kampus:</span>
                            <span className="font-mono text-primary font-medium break-all text-right">
                              {selectedUser.email}
                            </span>
                          </div>
                        </>
                      ) : (
                        <>
                          <div className="flex justify-between gap-4">
                            <span className="text-secondary">Nomor STR (Wajib):</span>
                            <span className="font-mono text-primary font-semibold">
                              {selectedUser.str_number || '-'}
                            </span>
                          </div>
                          <div className="flex justify-between gap-4">
                            <span className="text-secondary">NIDN (Opsional):</span>
                            <span className="font-mono text-primary font-medium">
                              {selectedUser.nidn || 'Tidak diisi'}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="space-y-4">
                    <h4 className="text-base font-semibold text-primary">Keamanan &amp; Kepatuhan Data</h4>
                    <div className="space-y-3 text-sm">
                      <div className="flex justify-between gap-4">
                        <span className="text-secondary">Enkripsi Password:</span>
                        <span className="text-green-600 dark:text-green-400 font-medium">Argon2id Hash</span>
                      </div>
                      <div className="flex justify-between gap-4">
                        <span className="text-secondary">Persetujuan Privasi:</span>
                        <span className="text-primary font-medium">
                          {selectedUser.privacy_acknowledged_at
                            ? formatDateTime(selectedUser.privacy_acknowledged_at)
                            : '-'}
                        </span>
                      </div>
                      <div className="flex justify-between gap-4">
                        <span className="text-secondary">Status Akun:</span>
                        <span className="text-orange-600 dark:text-orange-400 font-medium">
                          Nonaktif (Menunggu Approval)
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                <div className="border-t border-border/40 pt-6 flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedUser(null)}
                    className="min-h-[42px] px-6 py-2 bg-surface-elevated hover:bg-surface-hover text-secondary rounded-xl transition-colors"
                  >
                    Tutup
                  </button>

                  <div className="flex flex-wrap gap-3">
                    <button
                      type="button"
                      onClick={() => setVerificationAction('reject')}
                      className="inline-flex min-h-[42px] items-center gap-2 px-5 py-2 bg-red-600 hover:bg-red-700 text-white rounded-xl transition-colors text-sm font-medium"
                    >
                      <AppIcon name="XCircle" size={16} />
                      Reject Application
                    </button>
                    <button
                      type="button"
                      onClick={() => setVerificationAction('approve')}
                      className="inline-flex min-h-[42px] items-center gap-2 px-5 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl transition-colors text-sm font-medium"
                    >
                      <AppIcon name="CheckCircle" size={16} />
                      Approve Application
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
