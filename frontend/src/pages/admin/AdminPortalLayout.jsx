import React, { createContext, Suspense, useCallback, useContext, useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import AdminSideBar from './AdminSideBar';
import AppIcon from '../../components/AppIcon';
import PageLoader from '../../components/PageLoader';
import { useAuth } from '../../contexts/AuthContext';
import { listAdminRegistrations } from './adminRegistrationsApi';
import { ADMIN_NAV_ITEMS, resolveActiveAdminNav } from './adminNav.mjs';

const AdminLayoutContext = createContext({
  pendingCount: 0,
  setPendingCount: () => {},
  refreshPendingBadge: () => {},
});

export function useAdminLayout() {
  return useContext(AdminLayoutContext);
}

function AdminContentFallback() {
  return (
    <PageLoader
      variant="inline"
      title="Memuat Modul Admin"
      subtitle="Menyiapkan data monitoring Serene X-Core…"
      scope="Portal Admin"
    />
  );
}

export default function AdminPortalLayout() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [pendingCount, setPendingCount] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const activeNav = resolveActiveAdminNav(location.pathname);

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  const refreshPendingBadge = useCallback(async () => {
    try {
      const data = await listAdminRegistrations({ status: 'pending' });
      if (data?.counts && typeof data.counts.pending === 'number') {
        setPendingCount(data.counts.pending);
      }
    } catch {
      // Ignore transient badge errors; active page handles its own error state
    }
  }, []);

  useEffect(() => {
    refreshPendingBadge();
  }, [refreshPendingBadge]);

  const toggleMobileTheme = () => {
    const nextDark = !document.documentElement.classList.contains('dark');
    document.documentElement.classList.toggle('dark', nextDark);
    try {
      localStorage.setItem('xcore.theme', nextDark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  };

  return (
    <div className="flex min-h-screen bg-background theme-transition">
      {/* Persistent Desktop Sidebar — never unmounts across /admin/* routes */}
      <div
        className="hidden md:block flex-shrink-0 z-40 relative"
        style={{ width: 'var(--sidebar-width, 20rem)' }}
      >
        <AdminSideBar pendingCount={pendingCount} />
      </div>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col overflow-x-hidden">
        {/* Persistent Mobile Header (< md) */}
        <div className="md:hidden border-b border-primary bg-surface-elevated px-4 py-3 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => navigate('/admin/overview')}
              className="flex items-center gap-2.5 text-left min-w-0"
            >
              <img src="/serene-logo.png" alt="Serene X-Core" className="h-8 w-8 object-contain shrink-0" />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-primary truncate">Serene X-Core</div>
                <div className="text-[11px] text-secondary truncate">
                  Admin Portal · {activeNav.label}
                </div>
              </div>
            </button>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={toggleMobileTheme}
                aria-label="Ganti tema"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-primary bg-surface text-primary"
              >
                <AppIcon name="Moon" size={17} />
              </button>
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                aria-expanded={mobileMenuOpen}
                aria-label="Menu admin"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-primary bg-surface text-primary"
              >
                <AppIcon name={mobileMenuOpen ? 'X' : 'Menu'} size={18} />
              </button>
            </div>
          </div>

          {mobileMenuOpen && (
            <div className="mt-3 rounded-2xl border border-primary bg-surface p-3 space-y-2">
              <div className="space-y-1">
                {ADMIN_NAV_ITEMS.map((item) => {
                  const isActive =
                    location.pathname === item.path || location.pathname.startsWith(`${item.path}/`);
                  const badge = item.hasPendingBadge ? pendingCount : 0;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigate(item.path)}
                      className={`w-full min-h-[42px] flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${
                        isActive
                          ? 'bg-accent text-white'
                          : 'text-secondary hover:bg-surface-hover hover:text-primary'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <AppIcon name={item.icon} size={17} className="shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </span>
                      {badge > 0 && (
                        <span className="rounded-full bg-red-500 px-2 py-0.5 text-xs font-bold text-white">
                          {badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="border-t border-primary pt-3 flex items-center justify-between gap-3">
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
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-3 text-xs font-semibold text-red-600 dark:text-red-400 shrink-0"
                >
                  <AppIcon name="LogOut" size={15} />
                  <span>Sign Out</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Active Admin Route View */}
        <AdminLayoutContext.Provider value={{ pendingCount, setPendingCount, refreshPendingBadge }}>
          <div className="flex-1 min-w-0 flex flex-col">
            <Suspense fallback={<AdminContentFallback />}>
              <Outlet />
            </Suspense>
          </div>
        </AdminLayoutContext.Provider>
      </div>
    </div>
  );
}
