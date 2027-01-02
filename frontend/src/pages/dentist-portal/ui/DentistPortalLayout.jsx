import React, { Suspense, useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import SideBar from './SideBar';
import AppIcon from '../../../components/AppIcon';
import { useAuth } from '../../../contexts/AuthContext';
import { isDentistUser, isStudentUser } from '../../../utils/clinicRoles';
import {
  APPROVALS_UPDATED_EVENT,
  countStudentAttentionItems,
  listDpjpApprovals,
  listStudentSupervisors,
} from '../x-core/utils/studentApprovalsApi';
import { getCachedApprovalsBadge, setCachedApprovalsBadge } from '../../../utils/portalDataCache.mjs';

export default function DentistPortalLayout() {
  const { user, isEmbedMode, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const isDentist = isDentistUser(user);
  const isStudent = isStudentUser(user);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileApprovalsCount, setMobileApprovalsCount] = useState(() => getCachedApprovalsBadge(user?.id));

  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (isEmbedMode || (!isDentist && !isStudent)) return undefined;
    let alive = true;
    const loadCount = async () => {
      try {
        if (isDentist) {
          const res = await listDpjpApprovals('pending');
          const count = Number(res.pendingCount || 0);
          if (alive) {
            setCachedApprovalsBadge(user?.id, count);
            setMobileApprovalsCount(count);
          }
        } else if (isStudent) {
          const items = await listStudentSupervisors();
          const count = countStudentAttentionItems(items, user?.id);
          if (alive) {
            setCachedApprovalsBadge(user?.id, count);
            setMobileApprovalsCount(count);
          }
        }
      } catch {
        // Ignore transient badge load errors
      }
    };
    loadCount();
    window.addEventListener(APPROVALS_UPDATED_EVENT, loadCount);
    return () => {
      alive = false;
      window.removeEventListener(APPROVALS_UPDATED_EVENT, loadCount);
    };
  }, [isEmbedMode, isDentist, isStudent, user?.id]);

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
    <div className="flex min-h-screen md:h-screen bg-background md:overflow-hidden">
      {/* Persistent Desktop Sidebar — never unmounts across /x-core and /student-approvals */}
      {!isEmbedMode && (
        <div
          className="hidden md:block flex-shrink-0 z-50 relative"
          style={{ width: 'var(--sidebar-width, 20rem)' }}
        >
          <SideBar />
        </div>
      )}

      {/* Persistent Main Column */}
      <div className="flex-1 flex flex-col min-w-0 md:overflow-hidden">
        {/* Persistent Mobile Portal Top Bar + Drawer (< md) */}
        {!isEmbedMode && (
          <div className="md:hidden border-b border-primary bg-surface-elevated px-4 py-3 shrink-0">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => navigate('/x-core')}
                className="flex items-center gap-2.5 text-left min-w-0"
              >
                <img src="/serene-logo.png" alt="Serene X-Core" className="h-8 w-8 object-contain shrink-0" />
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-primary truncate">Serene X-Core</div>
                  <div className="text-[11px] text-secondary truncate">
                    {isStudent ? 'Student Workspace' : 'Dentist Workspace'}
                  </div>
                </div>
              </button>

              <div className="flex items-center gap-2 shrink-0">
                {(isDentist || isStudent) && (
                  <button
                    type="button"
                    onClick={() => navigate('/student-approvals')}
                    aria-label={isDentist ? 'Student Approval' : 'My Submissions'}
                    className={`relative inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border ${
                      location.pathname.startsWith('/student-approvals')
                        ? 'border-accent bg-accent text-white'
                        : 'border-primary bg-surface text-primary'
                    }`}
                  >
                    <AppIcon name="ClipboardCheck" size={18} />
                    {mobileApprovalsCount > 0 && (
                      <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-[10px] font-bold text-white flex items-center justify-center">
                        {mobileApprovalsCount > 99 ? '99+' : mobileApprovalsCount}
                      </span>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen((prev) => !prev)}
                  aria-expanded={mobileMenuOpen}
                  aria-label="Menu navigasi"
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-primary bg-surface text-primary"
                >
                  <AppIcon name={mobileMenuOpen ? 'X' : 'Menu'} size={18} />
                </button>
              </div>
            </div>

            {mobileMenuOpen && (
              <div className="mt-3 rounded-2xl border border-primary bg-surface p-3 space-y-2">
                <button
                  type="button"
                  onClick={() => { setMobileMenuOpen(false); navigate('/x-core'); }}
                  className={`w-full min-h-[44px] flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium ${
                    location.pathname.startsWith('/x-core')
                      ? 'bg-accent text-white'
                      : 'text-primary hover:bg-surface-hover'
                  }`}
                >
                  <AppIcon name="Cpu" size={18} className={location.pathname.startsWith('/x-core') ? 'text-white' : 'text-accent'} />
                  <span>X-Core Gallery</span>
                </button>
                {import.meta.env.DEV && (
                  <button
                    type="button"
                    onClick={() => { setMobileMenuOpen(false); navigate('/scan'); }}
                    className={`w-full min-h-[44px] flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium ${
                      location.pathname === '/scan'
                        ? 'bg-accent text-white'
                        : 'text-primary hover:bg-surface-hover'
                    }`}
                  >
                    <AppIcon name="QrCode" size={18} className={location.pathname === '/scan' ? 'text-white' : 'text-accent'} />
                    <span className="text-left leading-tight">
                      <span className="block">Scan</span>
                      <span className={`block text-[11px] font-normal ${location.pathname === '/scan' ? 'text-white/80' : 'text-secondary'}`}>
                        3D Reconstruction with Smartphone
                      </span>
                    </span>
                  </button>
                )}
                {(isDentist || isStudent) && (
                  <button
                    type="button"
                    onClick={() => { setMobileMenuOpen(false); navigate('/student-approvals'); }}
                    className={`w-full min-h-[44px] flex items-center justify-between gap-3 rounded-xl px-3 py-2 text-sm font-medium ${
                      location.pathname.startsWith('/student-approvals')
                        ? 'bg-accent text-white'
                        : 'text-primary hover:bg-surface-hover'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <AppIcon name="ClipboardCheck" size={18} className={location.pathname.startsWith('/student-approvals') ? 'text-white' : 'text-accent'} />
                      <span>{isDentist ? 'Student Approval' : 'My Submissions'}</span>
                    </span>
                    {mobileApprovalsCount > 0 && (
                      <span className="rounded-full bg-red-500 px-2 py-0.5 text-xs font-bold text-white">
                        {mobileApprovalsCount}
                      </span>
                    )}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { toggleMobileTheme(); setMobileMenuOpen(false); }}
                  className="w-full min-h-[44px] flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium text-secondary hover:bg-surface-hover hover:text-primary"
                >
                  <AppIcon name="SunMoon" size={18} />
                  <span>Ganti Tema (Light / Dark)</span>
                </button>
                <div className="border-t border-primary pt-2 flex items-center justify-between gap-3 px-2">
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-primary truncate">{user?.name || user?.email}</div>
                    <div className="text-[11px] text-secondary truncate">{user?.email}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      logout();
                      navigate('/login');
                    }}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-900/20 px-3 text-xs font-semibold text-red-600 dark:text-red-400"
                  >
                    <AppIcon name="LogOut" size={14} />
                    <span>Sign Out</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <Suspense fallback={null}>
          <Outlet />
        </Suspense>
      </div>
    </div>
  );
}
