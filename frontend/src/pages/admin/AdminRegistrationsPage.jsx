import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import AdminSideBar from './AdminSideBar';
import AppIcon from '../../components/AppIcon';
import { useAuth } from '../../contexts/AuthContext';
import { listAdminRegistrations } from './adminRegistrationsApi';
import RegistrationVerificationQueue from './RegistrationVerificationQueue';
import RegistrationDirectory from './RegistrationDirectory';

export default function AdminRegistrationsPage() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState('verification');
  const [registrations, setRegistrations] = useState([]);
  const [counts, setCounts] = useState({ pending: 0, approved: 0, rejected: 0, total: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const loadRegistrations = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await listAdminRegistrations({ status: 'all' });
      setRegistrations(Array.isArray(data?.registrations) ? data.registrations : []);
      if (data?.counts) {
        setCounts(data.counts);
      }
    } catch (err) {
      setError(
        err?.response?.data?.error
        || err?.response?.data?.message
        || err?.message
        || 'Gagal memuat daftar pendaftaran akun.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRegistrations();
  }, [loadRegistrations]);

  const tabs = [
    {
      id: 'verification',
      label: 'Verification Queue',
      icon: 'FileCheck',
      badge: counts.pending > 0 ? String(counts.pending) : null,
    },
    {
      id: 'directory',
      label: 'Account Directory',
      icon: 'Users',
      badge: null,
    },
  ];

  return (
    <div className="flex min-h-screen bg-background theme-transition">
      {/* Desktop Sidebar — exact SereneApps width container */}
      <div className="hidden md:block flex-shrink-0" style={{ width: 'var(--sidebar-width, 20rem)' }}>
        <AdminSideBar pendingCount={counts.pending} />
      </div>

      {/* Main Column — matches SereneApps DentistManagement/index.jsx */}
      <div className="flex-1 min-w-0 overflow-hidden flex flex-col">
        {/* Mobile Bar */}
        <div className="flex items-center justify-between gap-2 px-4 pt-4 md:hidden">
          <div className="flex items-center gap-2.5">
            <img src="/serene-logo.png" alt="Serene X-Core" className="h-8 w-8 object-contain" />
            <div>
              <div className="text-sm font-semibold text-primary">Serene X-Core</div>
              <div className="text-[11px] text-secondary">Admin Portal · Registration</div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-label="Menu admin"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-primary bg-surface-elevated text-primary"
          >
            <AppIcon name={mobileMenuOpen ? 'X' : 'Menu'} size={18} />
          </button>
        </div>

        {mobileMenuOpen && (
          <div className="mx-4 mt-3 rounded-2xl border border-primary bg-surface-elevated p-4 md:hidden">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-primary truncate">
                  {user?.name || 'Admin Serene X-Core'}
                </div>
                <div className="text-xs text-secondary truncate">
                  {user?.email} · Platform Admin
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  logout();
                  navigate('/login');
                }}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-3 text-xs font-semibold text-red-600 dark:text-red-400"
              >
                <AppIcon name="LogOut" size={15} />
                <span>Sign Out</span>
              </button>
            </div>
          </div>
        )}

        {/* Header Banner — exact SereneApps admin-page-header green/emerald gradient style */}
        <div className="p-4 md:p-8 pb-0">
          <section className="admin-page-header space-y-6 bg-gradient-to-r from-green-50 to-emerald-50 dark:from-green-900/20 dark:to-emerald-900/20 rounded-3xl p-6 md:p-8 border border-green-100 dark:border-green-800/30">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-accent">
                  Admin Portal
                </p>
                <h1 className="text-2xl font-bold text-primary">
                  Registration
                </h1>
                <p className="text-sm text-secondary max-w-2xl">
                  Kelola verifikasi pendaftaran akun dokter gigi (STR &amp; NIDN) dan mahasiswa (email kampus &amp; NIM) sebelum mengakses Serene X-Core
                </p>
              </div>

              <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-3 flex-shrink-0">
                <div className="flex items-center gap-3">
                  <div className="whitespace-nowrap rounded-2xl border border-border/40 bg-surface px-4 py-2 text-sm text-secondary">
                    {counts.total} total akun
                  </div>
                  <div className="whitespace-nowrap rounded-2xl border border-orange-200 bg-orange-50 dark:border-orange-800 dark:bg-orange-900/20 px-4 py-2 text-sm text-orange-600 dark:text-orange-400">
                    {counts.pending} pending
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setActiveTab('verification')}
                  className="inline-flex min-h-[40px] whitespace-nowrap items-center gap-2 rounded-xl bg-green-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:bg-green-700"
                >
                  <AppIcon name="UserCheck" size={16} />
                  <span>Verifikasi</span>
                </button>
              </div>
            </div>

            <div className="border-t border-border/40 pt-4">
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Tab pendaftaran">
                {tabs.map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === tab.id}
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex min-h-[40px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors relative ${
                      activeTab === tab.id
                        ? 'bg-accent text-white shadow-sm'
                        : 'text-secondary hover:text-primary hover:bg-surface'
                    }`}
                  >
                    <AppIcon name={tab.icon} size={16} />
                    <span>{tab.label}</span>
                    {tab.badge && (
                      <span className="ml-1 rounded-full bg-red-500 px-2 py-0.5 text-xs font-bold text-white">
                        {tab.badge}
                      </span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto px-4 md:px-8 pt-6 pb-8 bg-background theme-transition">
          {activeTab === 'verification' ? (
            <RegistrationVerificationQueue
              registrations={registrations}
              loading={loading}
              error={error}
              onRefresh={loadRegistrations}
            />
          ) : (
            <RegistrationDirectory
              registrations={registrations}
              loading={loading}
              error={error}
              onRefresh={loadRegistrations}
              onGoToVerification={() => setActiveTab('verification')}
            />
          )}
        </div>
      </div>
    </div>
  );
}
