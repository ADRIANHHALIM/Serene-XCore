import React, { useMemo, useState } from 'react';
import AppIcon from '../../components/AppIcon';
import ModalPortal from '../../components/ui/ModalPortal';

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

function getStatusBadge(status) {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2.5 py-1 text-xs font-medium text-green-700 dark:bg-green-900/30 dark:text-green-400">
        <AppIcon name="CheckCircle" size={12} />
        Verified
      </span>
    );
  }
  if (status === 'rejected') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-1 text-xs font-medium text-red-700 dark:bg-red-900/30 dark:text-red-400">
        <AppIcon name="XCircle" size={12} />
        Rejected
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-orange-100 px-2.5 py-1 text-xs font-medium text-orange-700 dark:bg-orange-900/30 dark:text-orange-400">
      <AppIcon name="Clock" size={12} />
      Pending
    </span>
  );
}

function getTypeBadge(accountType) {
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

export default function RegistrationDirectory({
  registrations,
  loading,
  error,
  onRefresh,
  onGoToVerification,
}) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterRole, setFilterRole] = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [selectedUser, setSelectedUser] = useState(null);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return registrations.filter((item) => {
      const matchesSearch =
        !q
        || String(item.full_name || '').toLowerCase().includes(q)
        || String(item.email || '').toLowerCase().includes(q)
        || String(item.str_number || '').toLowerCase().includes(q)
        || String(item.nidn || '').toLowerCase().includes(q)
        || String(item.nim || '').toLowerCase().includes(q);
      const matchesRole = filterRole === 'all' || item.account_type === filterRole;
      const matchesStatus = filterStatus === 'all' || item.registration_status === filterStatus;
      return matchesSearch && matchesRole && matchesStatus;
    });
  }, [registrations, searchQuery, filterRole, filterStatus]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <div className="text-center">
          <div className="animate-spin mb-4">
            <AppIcon name="Loader2" size={44} className="text-accent mx-auto" />
          </div>
          <p className="text-secondary">Memuat direktori akun...</p>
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
        <h3 className="text-lg font-medium text-red-800 dark:text-red-400 mb-2">Gagal Memuat Direktori</h3>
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
      {/* Filters & Search — matches SereneApps DentistDirectory.jsx */}
      <div className="bg-surface border border-border/40 rounded-2xl p-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          <div className="md:col-span-2">
            <label htmlFor="dir-search" className="block text-sm font-medium text-secondary mb-2">
              Cari Pendaftar
            </label>
            <div className="relative">
              <AppIcon
                name="Search"
                size={18}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-secondary"
              />
              <input
                id="dir-search"
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari nama, email, STR, NIDN, atau NIM..."
                className="w-full min-h-[42px] pl-10 pr-4 py-2 border border-border/40 rounded-lg bg-background text-sm text-primary placeholder:text-slate-500 dark:placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent"
              />
            </div>
          </div>

          <div>
            <label htmlFor="dir-role" className="block text-sm font-medium text-secondary mb-2">
              Jenis Akun
            </label>
            <select
              id="dir-role"
              value={filterRole}
              onChange={(e) => setFilterRole(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 border border-border/40 rounded-lg bg-background text-sm text-primary focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent"
            >
              <option value="all">Semua Peran</option>
              <option value="dentist">Dokter Gigi</option>
              <option value="student">Mahasiswa</option>
            </select>
          </div>

          <div>
            <label htmlFor="dir-status" className="block text-sm font-medium text-secondary mb-2">
              Status Verifikasi
            </label>
            <select
              id="dir-status"
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="w-full min-h-[42px] px-3 py-2 border border-border/40 rounded-lg bg-background text-sm text-primary focus:outline-none focus:ring-2 focus:ring-accent/20 focus:border-accent"
            >
              <option value="all">Semua Status</option>
              <option value="approved">Verified / Approved</option>
              <option value="pending">Pending</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
        </div>
      </div>

      {/* Results Summary */}
      <div className="flex items-center justify-between">
        <p className="text-sm text-secondary">
          Menampilkan {filtered.length} dari {registrations.length} akun terdaftar
        </p>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-2 px-3 py-2 text-sm text-secondary hover:text-primary transition-colors"
        >
          <AppIcon name="RefreshCw" size={16} />
          Refresh
        </button>
      </div>

      {/* Directory List */}
      <div className="bg-surface border border-border/40 rounded-2xl overflow-hidden">
        {filtered.length > 0 ? (
          <div className="divide-y divide-border/40">
            {filtered.map((item) => {
              const isStudent = item.account_type === 'student';
              return (
                <div key={item.id} className="p-6 hover:bg-surface-elevated transition-colors">
                  <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
                    <div className="flex items-start space-x-4 flex-1 min-w-0">
                      <div className="w-12 h-12 rounded-full bg-gradient-to-br from-green-100 to-emerald-100 dark:from-green-900/30 dark:to-emerald-900/30 flex items-center justify-center flex-shrink-0">
                        <AppIcon
                          name={isStudent ? 'GraduationCap' : 'User'}
                          size={22}
                          className="text-green-600 dark:text-green-400"
                        />
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2.5 mb-2 flex-wrap">
                          <h3 className="text-lg font-semibold text-primary truncate">{item.full_name}</h3>
                          {getStatusBadge(item.registration_status)}
                          {getTypeBadge(item.account_type)}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm text-secondary">
                          <div className="flex items-center gap-2 min-w-0">
                            <AppIcon name="Mail" size={14} className="flex-shrink-0" />
                            <span className="truncate">{item.email}</span>
                          </div>
                          {isStudent ? (
                            <div className="flex items-center gap-2">
                              <AppIcon name="CreditCard" size={14} className="flex-shrink-0" />
                              <span className="font-mono">NIM: {item.nim || '-'}</span>
                            </div>
                          ) : (
                            <>
                              <div className="flex items-center gap-2">
                                <AppIcon name="FileText" size={14} className="flex-shrink-0" />
                                <span className="font-mono">STR: {item.str_number || '-'}</span>
                              </div>
                              {item.nidn && (
                                <div className="flex items-center gap-2">
                                  <AppIcon name="Award" size={14} className="flex-shrink-0" />
                                  <span className="font-mono">NIDN: {item.nidn}</span>
                                </div>
                              )}
                            </>
                          )}
                          <div className="flex items-center gap-2">
                            <AppIcon name="Calendar" size={14} className="flex-shrink-0" />
                            <span>Daftar {formatDate(item.created_at)}</span>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedUser(item)}
                        className="inline-flex min-h-[40px] items-center gap-2 px-3 py-2 text-sm font-medium text-accent hover:bg-accent/10 rounded-lg border border-accent/20 transition-colors"
                      >
                        <AppIcon name="Eye" size={16} />
                        View Details
                      </button>

                      {item.registration_status === 'pending' && (
                        <button
                          type="button"
                          onClick={onGoToVerification}
                          className="inline-flex min-h-[40px] items-center gap-2 px-3 py-2 text-sm font-medium text-green-600 dark:text-green-400 hover:bg-green-50 dark:hover:bg-green-900/20 rounded-lg border border-green-200 dark:border-green-800 transition-colors"
                        >
                          <AppIcon name="CheckCircle" size={16} />
                          Verify
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="p-12 text-center">
            <div className="w-16 h-16 bg-gray-100 dark:bg-gray-800 rounded-full flex items-center justify-center mx-auto mb-4">
              <AppIcon name="Users" size={32} className="text-gray-400" />
            </div>
            <h3 className="text-lg font-medium text-primary mb-2">Tidak Ada Akun Ditemukan</h3>
            <p className="text-secondary">
              {searchQuery || filterRole !== 'all' || filterStatus !== 'all'
                ? 'Coba ubah kata kunci pencarian atau filter status.'
                : 'Belum ada akun dokter gigi atau mahasiswa terdaftar.'}
            </p>
          </div>
        )}
      </div>

      {/* Account Detail Modal — matches SereneApps DentistDirectory.jsx */}
      {selectedUser && (
        <ModalPortal>
          <div
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={() => setSelectedUser(null)}
          >
            <div
              className="relative w-full max-w-3xl max-h-[90vh] bg-surface rounded-2xl shadow-2xl border border-border overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-6 border-b border-border/40">
                <div className="flex items-center justify-between">
                  <h2 className="text-xl font-semibold text-primary">Account Details</h2>
                  <button
                    type="button"
                    onClick={() => setSelectedUser(null)}
                    aria-label="Tutup detail akun"
                    className="p-2 hover:bg-surface-elevated rounded-full transition-colors"
                  >
                    <AppIcon name="X" size={20} className="text-secondary" />
                  </button>
                </div>
              </div>

              <div className="p-6 space-y-6">
                <div className="flex items-start gap-5">
                  <div className="relative flex-shrink-0">
                    <div className="w-20 h-20 rounded-2xl bg-accent/10 flex items-center justify-center border-2 border-border/20">
                      <AppIcon
                        name={selectedUser.account_type === 'student' ? 'GraduationCap' : 'User'}
                        size={36}
                        className="text-accent"
                      />
                    </div>
                    <div
                      className={`absolute -top-1 -right-1 w-7 h-7 rounded-full flex items-center justify-center ${
                        selectedUser.registration_status === 'approved'
                          ? 'bg-green-500'
                          : selectedUser.registration_status === 'rejected'
                            ? 'bg-red-500'
                            : 'bg-orange-500'
                      }`}
                    >
                      <AppIcon
                        name={
                          selectedUser.registration_status === 'approved'
                            ? 'Check'
                            : selectedUser.registration_status === 'rejected'
                              ? 'X'
                              : 'Clock'
                        }
                        size={14}
                        className="text-white"
                      />
                    </div>
                  </div>

                  <div className="flex-1 space-y-2 min-w-0">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <h3 className="text-2xl font-bold text-primary">{selectedUser.full_name}</h3>
                      {getStatusBadge(selectedUser.registration_status)}
                      {getTypeBadge(selectedUser.account_type)}
                    </div>
                    <p className="text-sm text-secondary">{selectedUser.email}</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 border-t border-border/40 pt-6 text-sm">
                  <div className="space-y-3">
                    <h4 className="text-base font-semibold text-primary">Kredensial</h4>
                    {selectedUser.account_type === 'student' ? (
                      <>
                        <div className="flex justify-between gap-4">
                          <span className="text-secondary">NIM:</span>
                          <span className="font-mono font-semibold text-primary">{selectedUser.nim || '-'}</span>
                        </div>
                        <div className="flex justify-between gap-4">
                          <span className="text-secondary">Email Kampus:</span>
                          <span className="font-mono text-primary break-all text-right">{selectedUser.email}</span>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex justify-between gap-4">
                          <span className="text-secondary">Nomor STR:</span>
                          <span className="font-mono font-semibold text-primary">{selectedUser.str_number || '-'}</span>
                        </div>
                        <div className="flex justify-between gap-4">
                          <span className="text-secondary">NIDN:</span>
                          <span className="font-mono text-primary">{selectedUser.nidn || 'Tidak diisi'}</span>
                        </div>
                      </>
                    )}
                  </div>

                  <div className="space-y-3">
                    <h4 className="text-base font-semibold text-primary">Riwayat Verifikasi</h4>
                    <div className="flex justify-between gap-4">
                      <span className="text-secondary">Tanggal Daftar:</span>
                      <span className="text-primary">{formatDateTime(selectedUser.created_at)}</span>
                    </div>
                    <div className="flex justify-between gap-4">
                      <span className="text-secondary">Persetujuan Privasi:</span>
                      <span className="text-primary">
                        {selectedUser.privacy_acknowledged_at
                          ? formatDateTime(selectedUser.privacy_acknowledged_at)
                          : 'Akun eksisting'}
                      </span>
                    </div>
                    {selectedUser.registration_reviewed_at && (
                      <div className="flex justify-between gap-4">
                        <span className="text-secondary">Ditinjau Pada:</span>
                        <span className="text-primary">{formatDateTime(selectedUser.registration_reviewed_at)}</span>
                      </div>
                    )}
                    {selectedUser.reviewed_by_name && (
                      <div className="flex justify-between gap-4">
                        <span className="text-secondary">Ditinjau Oleh:</span>
                        <span className="text-primary">{selectedUser.reviewed_by_name}</span>
                      </div>
                    )}
                  </div>
                </div>

                {selectedUser.registration_rejection_reason && (
                  <div className="rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 p-4 text-sm text-red-700 dark:text-red-300">
                    <strong>Alasan penolakan:</strong> {selectedUser.registration_rejection_reason}
                  </div>
                )}

                <div className="border-t border-border/40 pt-4 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setSelectedUser(null)}
                    className="min-h-[40px] px-5 py-2 bg-surface-elevated hover:bg-surface-hover text-secondary rounded-xl text-sm font-medium transition-colors"
                  >
                    Tutup
                  </button>
                </div>
              </div>
            </div>
          </div>
        </ModalPortal>
      )}
    </div>
  );
}
