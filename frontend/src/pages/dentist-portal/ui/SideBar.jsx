import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { QrCode } from 'lucide-react';
import Icon from '../../../components/AppIcon';
import { useAuth } from '../../../contexts/AuthContext';
import { isDentistUser, isStudentUser } from '../../../utils/clinicRoles';
import {
  APPROVALS_UPDATED_EVENT,
  countStudentAttentionItems,
  listDpjpApprovals,
  listStudentSupervisors,
} from '../x-core/utils/studentApprovalsApi';
import { getCachedApprovalsBadge, setCachedApprovalsBadge } from '../../../utils/portalDataCache.mjs';

const SIDEBAR_WIDTH_TRANSITION = 'width 620ms cubic-bezier(0.16, 1, 0.3, 1)';
const THEME_STORAGE_KEY = 'xcore.theme';
const SIDEBAR_COLLAPSED_KEY = 'xcore.sidebar.collapsed';

let xCorePrefetched = false;
let approvalsPrefetched = false;
const prefetchXCore = () => {
  if (xCorePrefetched) return;
  xCorePrefetched = true;
  import('../x-core').catch(() => { xCorePrefetched = false; });
};
const prefetchApprovals = () => {
  if (approvalsPrefetched) return;
  approvalsPrefetched = true;
  import('../x-core/StudentApprovalsPage').catch(() => { approvalsPrefetched = false; });
};

const SideBar = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const isApprovalsRoute = location.pathname.startsWith('/student-approvals');
  const isWorkspaceRoute = location.pathname.startsWith('/x-core');
  const { user, storageQuota, isEmbedMode, logout } = useAuth();
  const isDentist = isDentistUser(user);
  const isStudent = isStudentUser(user);
  const [pendingApprovalsCount, setPendingApprovalsCount] = useState(() => getCachedApprovalsBadge(user?.id));

  const refreshApprovalsCount = useCallback(async () => {
    if (isEmbedMode || (!isDentist && !isStudent)) return;
    try {
      if (isDentist) {
        const res = await listDpjpApprovals('pending');
        const nextCount = Number(res.pendingCount || 0);
        setCachedApprovalsBadge(user?.id, nextCount);
        setPendingApprovalsCount(nextCount);
      } else if (isStudent) {
        const items = await listStudentSupervisors();
        const nextCount = countStudentAttentionItems(items, user?.id);
        setCachedApprovalsBadge(user?.id, nextCount);
        setPendingApprovalsCount(nextCount);
      }
    } catch {
      // Ignore transient network errors in background badge refresh
    }
  }, [isDentist, isStudent, isEmbedMode, user?.id]);

  useEffect(() => {
    if (isEmbedMode || (!isDentist && !isStudent)) return undefined;
    refreshApprovalsCount();

    const onUpdated = () => refreshApprovalsCount();
    const onFocus = () => refreshApprovalsCount();
    const onVisible = () => {
      if (!document.hidden) refreshApprovalsCount();
    };
    const intervalId = window.setInterval(() => {
      if (!document.hidden) refreshApprovalsCount();
    }, 30000);

    window.addEventListener(APPROVALS_UPDATED_EVENT, onUpdated);
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener(APPROVALS_UPDATED_EVENT, onUpdated);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [isDentist, isStudent, isEmbedMode, refreshApprovalsCount]);

  const [isCollapsed, setIsCollapsed] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      const saved = localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
      if (saved === 'true') return true;
      if (saved === 'false') return false;
    } catch {
      // Ignore storage errors
    }
    return window.matchMedia('(max-width: 767px)').matches;
  });
  const [isUserMenuOpen, setIsUserMenuOpen] = useState(false);
  const [isDark, setIsDark] = useState(() => {
    if (typeof window === 'undefined') return false;
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark') return true;
    if (saved === 'light') return false;
    return document.documentElement.classList.contains('dark');
  });
  const userMenuRef = useRef(null);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, isDark ? 'dark' : 'light');
    } catch {
      // Ignore storage errors
    }
  }, [isDark]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (userMenuRef.current && !userMenuRef.current.contains(e.target)) {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  useLayoutEffect(() => {
    if (isEmbedMode) {
      document.documentElement.style.setProperty('--sidebar-width', '0px');
      return undefined;
    }
    document.documentElement.style.setProperty('--sidebar-width', isCollapsed ? '7rem' : '20rem');
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, isCollapsed ? 'true' : 'false');
    } catch {
      // Ignore storage errors
    }
    return undefined;
  }, [isCollapsed, isEmbedMode]);

  useEffect(() => {
    const mobileQuery = window.matchMedia('(max-width: 767px)');
    const collapseForMobile = (event) => {
      if (event.matches) setIsCollapsed(true);
    };
    mobileQuery.addEventListener('change', collapseForMobile);
    return () => mobileQuery.removeEventListener('change', collapseForMobile);
  }, []);

  if (isEmbedMode) {
    return null;
  }

  const formatGb = (bytes) => `${((Number(bytes) || 0) / 1024 ** 3).toFixed(2)} GB`;

  const handleLogout = () => {
    setIsUserMenuOpen(false);
    logout();
    navigate('/login');
  };

  return (
    <div className="sticky top-0 h-screen p-4">
        <div
          className={`h-full flex flex-col ${isCollapsed ? 'overflow-visible' : 'overflow-hidden'} rounded-3xl bg-surface-elevated border border-primary shadow-theme-lg theme-transition ${isCollapsed ? 'w-20' : 'w-72'}`}
          style={{
            transition: SIDEBAR_WIDTH_TRANSITION,
            willChange: 'width',
          }}
        >
          {/* Header */}
          <div className={`border-b border-primary theme-transition ${isCollapsed ? 'px-2 py-3' : 'px-6 py-4'}`}>
            <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'justify-between'}`}>
              <div className="flex items-center space-x-3">
                <div className="flex flex-col items-center">
                  <div
                    className={`flex items-center justify-center rounded-2xl bg-accent/15 text-accent border border-accent/25 ${
                      isCollapsed ? 'w-11 h-11' : 'w-12 h-12'
                    }`}
                  >
                    <img src="/serene-logo.png" alt="Serene X-Core" className={isCollapsed ? 'h-6 w-6 object-contain' : 'h-7 w-7 object-contain'} />
                  </div>
                  {isCollapsed && (
                    <button
                      type="button"
                      onClick={() => setIsCollapsed(false)}
                      className="mt-2 p-1 rounded text-secondary hover:bg-surface-hover hover:text-primary"
                      title="Expand sidebar"
                    >
                      <Icon name="ChevronRight" size={16} />
                    </button>
                  )}
                </div>
                {!isCollapsed && (
                  <div>
                    <h1 className="text-lg font-semibold text-primary">X-Core</h1>
                    <p className="text-xs text-secondary">{isStudent ? 'Student Workspace' : 'Dentist Workspace'}</p>
                  </div>
                )}
              </div>

              {!isCollapsed && (
                <button
                  type="button"
                  onClick={() => setIsCollapsed(true)}
                  className="p-2 rounded-lg text-secondary hover:bg-surface-hover hover:text-primary ml-1"
                  title="Collapse sidebar"
                >
                  <Icon name="ChevronLeft" size={18} />
                </button>
              )}
            </div>
          </div>

          {/* Single-Feature Workspace Indicator */}
          <nav className="flex-1 p-4 flex flex-col gap-3">
            <div className="relative group">
              <button
                type="button"
                onMouseEnter={prefetchXCore}
                onFocus={prefetchXCore}
                onClick={() => navigate('/x-core')}
                className={`w-full flex items-center rounded-lg transition ${isWorkspaceRoute ? 'bg-accent text-white' : 'border border-primary bg-surface hover:bg-surface-hover text-primary'} ${
                  isCollapsed ? 'justify-center p-3' : 'px-3 py-2.5 space-x-3'
                }`}
                title={isCollapsed ? 'X-Core Gallery' : undefined}
              >
                <div className="w-5 h-5 flex items-center justify-center">
                  <Icon name="Cpu" size={20} />
                </div>
                {!isCollapsed && (
                  <div className="flex-1 text-left">
                    <div className="font-medium text-sm">X-Core</div>
                    <div className={`text-xs ${isWorkspaceRoute ? 'opacity-75' : 'text-secondary'}`}>Gallery &amp; Workstation</div>
                  </div>
                )}
              </button>

              {isCollapsed && (
                <div className="absolute left-full ml-2 top-1/2 -translate-y-1/2 px-2 py-1.5 text-xs rounded-md shadow-theme-lg opacity-0 group-hover:opacity-100 pointer-events-none whitespace-nowrap z-50 bg-surface-elevated border border-primary text-primary">
                  <div className="font-medium">X-Core</div>
                  <div className="text-xs opacity-70 mt-0.5">Clinical Imaging Workspace</div>
                </div>
              )}
            </div>

            {import.meta.env.DEV && (
              <div className="relative group">
                <button
                  type="button"
                  aria-label="Scan"
                  aria-current={location.pathname === '/scan' ? 'page' : undefined}
                  title={isCollapsed ? 'Scan — 3D Reconstruction with Smartphone' : undefined}
                  onClick={() => navigate('/scan')}
                  className={`w-full flex items-center rounded-lg transition ${
                    location.pathname === '/scan'
                      ? 'bg-accent text-white shadow-lg'
                      : 'border border-primary bg-surface hover:bg-surface-hover text-primary'
                  } ${isCollapsed ? 'justify-center p-3' : 'px-3 py-2.5 space-x-3'}`}
                >
                  <div className="w-5 h-5 flex items-center justify-center shrink-0">
                    <QrCode size={20} aria-hidden="true" />
                  </div>
                  {!isCollapsed && (
                    <div className="flex-1 text-left min-w-0">
                      <div className="font-medium text-sm truncate">Scan</div>
                      <div className={`text-[11px] leading-tight ${location.pathname === '/scan' ? 'opacity-80' : 'text-secondary'}`}>
                        3D Reconstruction with Smartphone
                      </div>
                    </div>
                  )}
                </button>

                {isCollapsed && (
                  <div className="absolute left-full ml-2 top-1/2 -translate-y-1/2 px-2.5 py-1.5 text-xs rounded-md shadow-theme-lg opacity-0 group-hover:opacity-100 pointer-events-none whitespace-nowrap z-50 bg-surface-elevated border border-primary text-primary">
                    <div className="font-medium">Scan</div>
                    <div className="text-xs opacity-70 mt-0.5">3D Reconstruction with Smartphone</div>
                  </div>
                )}
              </div>
            )}

            {(isDentist || isStudent) && (
              <div className="relative group">
                <button
                  type="button"
                  onMouseEnter={prefetchApprovals}
                  onFocus={prefetchApprovals}
                  onClick={() => navigate('/student-approvals')}
                  aria-label={
                    pendingApprovalsCount > 0
                      ? `${isDentist ? 'Student Approval' : 'My Submissions'} (${pendingApprovalsCount} perlu dicek)`
                      : (isDentist ? 'Student Approval' : 'My Submissions')
                  }
                  className={`relative w-full flex items-center rounded-lg transition ${isApprovalsRoute ? 'bg-accent text-white shadow-lg' : 'border border-primary bg-surface hover:bg-surface-hover text-primary'} ${
                    isCollapsed ? 'justify-center p-3' : 'px-3 py-2.5 space-x-3'
                  }`}
                  title={isCollapsed ? (isDentist ? 'Student Approval' : 'My DPJP Submissions') : undefined}
                >
                  <div className="w-5 h-5 flex items-center justify-center">
                    <Icon name="ClipboardCheck" size={20} />
                  </div>
                  {isCollapsed && pendingApprovalsCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1.5 rounded-full bg-red-500 text-[11px] font-bold text-white border-2 border-surface-elevated flex items-center justify-center shadow-sm"
                    >
                      {pendingApprovalsCount > 99 ? '99+' : pendingApprovalsCount}
                    </span>
                  )}
                  {!isCollapsed && (
                    <div className="flex-1 flex items-center justify-between gap-2 text-left min-w-0">
                      <div className="min-w-0">
                        <div className="font-medium text-sm truncate">
                          {isDentist ? 'Student Approval' : 'My Submissions'}
                        </div>
                        <div className={`text-xs truncate ${isApprovalsRoute ? 'opacity-75' : 'text-secondary'}`}>
                          {isDentist ? 'DPJP Read-Only Review' : 'DPJP Approval & Revisions'}
                        </div>
                      </div>
                      {pendingApprovalsCount > 0 && (
                        <span className="shrink-0 min-w-[22px] rounded-full bg-red-500 px-2 py-0.5 text-center text-xs font-bold text-white shadow-sm">
                          {pendingApprovalsCount > 99 ? '99+' : pendingApprovalsCount}
                        </span>
                      )}
                    </div>
                  )}
                </button>

                {isCollapsed && (
                  <div className="absolute left-full ml-2 top-1/2 -translate-y-1/2 px-2.5 py-1.5 text-xs rounded-md shadow-theme-lg opacity-0 group-hover:opacity-100 pointer-events-none whitespace-nowrap z-50 bg-surface-elevated border border-primary text-primary">
                    <div className="font-medium">
                      {isDentist ? 'Student Approval' : 'My Submissions'}
                    </div>
                    <div className="text-xs opacity-70 mt-0.5">
                      {pendingApprovalsCount > 0
                        ? `${pendingApprovalsCount} perlu dicek`
                        : (isDentist ? 'DPJP Read-Only Review' : 'DPJP Approval & Revisions')}
                    </div>
                  </div>
                )}
              </div>
            )}
          </nav>

          {/* Footer: Storage Quota, Theme Toggle & Dentist Profile */}
          <div className="border-t border-primary p-4 space-y-3 bg-surface-elevated rounded-b-3xl">
            {!isCollapsed && storageQuota && (
              <div className="rounded-lg border border-primary bg-surface px-3 py-2 text-xs">
                <div className="flex items-center justify-between text-secondary">
                  <span className="font-medium">Storage Quota</span>
                  <span className="font-mono text-primary">{storageQuota.percent}%</span>
                </div>
                <p className="mt-1 font-mono text-[11px] text-muted">
                  {formatGb(storageQuota.usage)} / {formatGb(storageQuota.limit)}
                </p>
              </div>
            )}

            <button
              type="button"
              onClick={() => setIsDark((prev) => !prev)}
              className={`w-full flex items-center justify-start rounded-lg text-secondary hover:bg-surface-hover hover:text-primary transition ${
                isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2.5 space-x-3'
              }`}
              title={isCollapsed ? (isDark ? 'Light Mode' : 'Dark Mode') : undefined}
            >
              <Icon name={isDark ? 'Sun' : 'Moon'} size={22} className="flex-shrink-0" />
              {!isCollapsed && (
                <span className="text-sm font-medium">{isDark ? 'Light Mode' : 'Dark Mode'}</span>
              )}
            </button>

            <div className="relative" ref={userMenuRef}>
              <button
                type="button"
                onClick={() => setIsUserMenuOpen((open) => !open)}
                className={`w-full flex items-center pt-2 border-t rounded-lg transition-all duration-200 ${
                  isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2.5 space-x-3'
                } ${
                  isUserMenuOpen
                    ? 'bg-surface-hover border-accent'
                    : 'hover:bg-surface-hover border-primary'
                }`}
                style={{
                  borderColor: isUserMenuOpen
                    ? '#A08A48'
                    : isDark
                      ? 'rgba(148,163,184,.2)'
                      : 'rgba(156,163,175,.3)',
                }}
                title={isCollapsed ? 'Dentist Account' : undefined}
              >
                <Icon name="User" size={isCollapsed ? 26 : 22} style={{ color: '#A08A48' }} />
                {!isCollapsed && (
                  <div className="flex-1 min-w-0 text-left">
                    <p className={`font-medium text-sm truncate ${isDark ? 'text-slate-100' : 'text-gray-900'}`}>
                      {user?.name || user?.email || (
                        <span
                          className={`inline-block h-3.5 w-24 rounded align-middle animate-pulse ${isDark ? 'bg-slate-700' : 'bg-slate-200'}`}
                          aria-label="Memuat akun pengguna"
                        />
                      )}
                    </p>
                    <p className={`text-xs truncate ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>
                      {isStudent ? 'Student' : 'Dentist'}
                    </p>
                  </div>
                )}
                {!isCollapsed && (
                  <Icon
                    name={isUserMenuOpen ? 'ChevronUp' : 'ChevronDown'}
                    size={16}
                    style={{ color: isUserMenuOpen ? '#A08A48' : isDark ? '#94A3B8' : '#6B7280' }}
                  />
                )}
              </button>

              {isUserMenuOpen && (
                <div
                  className={`absolute bg-surface-elevated border border-primary shadow-theme-lg overflow-hidden z-50 ${
                    isCollapsed
                      ? 'bottom-0 left-full ml-8 w-64'
                      : 'bottom-full left-0 mb-2 w-full min-w-[240px]'
                  }`}
                  style={{ animation: 'slideUp .2s cubic-bezier(0.4,0,0.2,1)', borderRadius: 25 }}
                >
                  <div
                    className="p-4 border-b border-primary bg-gradient-to-r from-accent/10 to-accent/5"
                    style={{ borderTopLeftRadius: 25, borderTopRightRadius: 25 }}
                  >
                    <div className="flex items-center space-x-3">
                      <Icon name="User" size={28} style={{ color: '#A08A48' }} />
                      <div className="flex-1 min-w-0">
                        <p className={`font-semibold text-sm truncate ${isDark ? 'text-slate-100' : 'text-gray-900'}`}>
                          {user?.name || user?.email}
                        </p>
                        <p className={`text-xs truncate ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>
                          {user?.email}
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="py-2" style={{ borderBottomLeftRadius: 25, borderBottomRightRadius: 25 }}>
                    <button
                      type="button"
                      onClick={handleLogout}
                      className="flex items-center px-4 py-3 text-left hover:bg-red-500 hover:bg-opacity-15 text-red-500 hover:text-red-400"
                      style={{ borderRadius: 15, margin: '0 12px', width: 'calc(100% - 24px)' }}
                    >
                      <Icon name="LogOut" size={18} className="mr-3" />
                      <div>
                        <div className="font-medium text-sm">Sign Out</div>
                        <div className="text-xs opacity-70">Sign out from account</div>
                      </div>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
  );
};

export default SideBar;
