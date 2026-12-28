import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import AppIcon from '../../components/AppIcon';
import { useAuth } from '../../contexts/AuthContext';
import { ADMIN_NAV_ITEMS } from './adminNav.mjs';

const SIDEBAR_WIDTH_TRANSITION = 'width 620ms cubic-bezier(0.16, 1, 0.3, 1)';
const THEME_STORAGE_KEY = 'xcore.theme';
const SIDEBAR_COLLAPSED_KEY = 'xcore.sidebar.collapsed';

export default function AdminSideBar({ pendingCount = 0 }) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user, logout } = useAuth();

  const [isCollapsed, setIsCollapsed] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      const saved = localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
      if (saved === 'true') return true;
      if (saved === 'false') return false;
    } catch {
      // Ignore storage errors
    }
    return false;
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
    const handleClickOutside = (event) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target)) {
        setIsUserMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useLayoutEffect(() => {
    document.body.classList.toggle('sidebar-collapsed', isCollapsed);
    document.documentElement.style.setProperty('--sidebar-width', isCollapsed ? '7rem' : '20rem');
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, isCollapsed ? 'true' : 'false');
    } catch {
      // Ignore storage errors
    }
  }, [isCollapsed]);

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
        {/* Header — matches SereneApps sidebar-admin.jsx */}
        <div className={`border-b border-primary theme-transition ${isCollapsed ? 'px-2 py-3' : 'px-6 py-4'}`}>
          <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'justify-between'}`}>
            <div className="flex items-center space-x-3">
              <div className="flex flex-col items-center">
                <img
                  src="/serene-logo.png"
                  alt="Serene X-Core Logo"
                  className={isCollapsed ? 'w-11 h-11 object-contain' : 'w-12 h-12 object-contain'}
                />
                {isCollapsed && (
                  <button
                    type="button"
                    onClick={() => setIsCollapsed(false)}
                    aria-label="Expand sidebar"
                    aria-expanded={false}
                    className="mt-2 p-1 rounded text-secondary hover:bg-surface-hover hover:text-primary"
                    title="Expand sidebar"
                  >
                    <AppIcon name="ChevronRight" size={16} />
                  </button>
                )}
              </div>
              {!isCollapsed && (
                <div>
                  <h1 className="text-lg font-semibold text-primary">Serene X-Core</h1>
                  <p className="text-xs text-secondary">Admin Portal</p>
                </div>
              )}
            </div>

            {!isCollapsed && (
              <button
                type="button"
                onClick={() => setIsCollapsed(true)}
                aria-label="Collapse sidebar"
                aria-expanded={true}
                className="p-2 rounded-lg text-secondary hover:bg-surface-hover hover:text-primary ml-1"
                title="Collapse sidebar"
              >
                <AppIcon name="ChevronLeft" size={18} />
              </button>
            )}
          </div>
        </div>

        {/* Navigation */}
        <nav
          className={`flex-1 px-3 py-4 ${isCollapsed ? 'overflow-visible' : 'overflow-y-auto overflow-x-hidden'} bg-surface-elevated`}
          aria-label="Menu admin"
        >
          <div className={isCollapsed ? 'space-y-2' : 'space-y-1'}>
            {ADMIN_NAV_ITEMS.map((item) => {
              const isActive =
                location.pathname === item.path || location.pathname.startsWith(`${item.path}/`);
              const badgeCount = item.hasPendingBadge ? pendingCount : 0;

              return (
                <div key={item.id} className="relative group">
                  <button
                    type="button"
                    onClick={() => navigate(item.path)}
                    aria-current={isActive ? 'page' : undefined}
                    aria-label={item.label}
                    className={`relative w-full min-h-[44px] flex items-center rounded-lg ${isCollapsed ? 'justify-center p-3' : 'px-3 py-2.5 space-x-3'} ${
                      isActive
                        ? 'bg-accent text-white shadow-lg'
                        : 'text-secondary hover:bg-surface-hover hover:text-primary'
                    } transition-all duration-200`}
                    title={isCollapsed ? item.label : undefined}
                  >
                    <div className="w-5 h-5 flex items-center justify-center flex-shrink-0">
                      <AppIcon name={item.icon} size={20} />
                    </div>
                    {isCollapsed && badgeCount > 0 && (
                      <span
                        aria-hidden="true"
                        className="absolute -top-1.5 -right-1.5 min-w-[20px] h-5 px-1.5 rounded-full bg-red-500 text-[11px] font-bold text-white border-2 border-surface-elevated flex items-center justify-center shadow-sm"
                      >
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </span>
                    )}
                    {!isCollapsed && (
                      <div className="flex-1 min-w-0 text-left">
                        <div className="font-medium text-sm truncate">{item.label}</div>
                        <div className="text-xs opacity-75 truncate">{item.subtitle}</div>
                      </div>
                    )}
                    {!isCollapsed && badgeCount > 0 && (
                      <span className="px-2 py-0.5 bg-red-500 text-white text-xs font-semibold rounded-full flex-shrink-0">
                        {badgeCount > 99 ? '99+' : badgeCount}
                      </span>
                    )}
                    {isActive && !isCollapsed && (
                      <div
                        className="w-1 h-6 rounded-full flex-shrink-0"
                        style={{ backgroundColor: 'rgba(255, 255, 255, 0.85)' }}
                      />
                    )}
                  </button>

                  {isCollapsed && (
                    <div className="absolute left-full ml-2 top-1/2 -translate-y-1/2 px-3 py-2 text-xs rounded-xl shadow-theme-lg opacity-0 group-hover:opacity-100 pointer-events-none whitespace-nowrap z-50 bg-surface-elevated border border-primary text-primary max-w-xs">
                      <div className="font-medium">{item.label}</div>
                      <div className="text-xs opacity-70 mt-1">{item.subtitle}</div>
                      {badgeCount > 0 && (
                        <div className="text-xs opacity-70 mt-1">{badgeCount} pending</div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {!isCollapsed && (
            <div className="mt-3 mb-2 px-1">
              <div className="bg-gradient-to-r from-accent/10 to-accent/5 border border-accent/20 rounded-xl p-2.5">
                <div className="flex items-center space-x-2 mb-1.5">
                  <AppIcon name="Shield" size={14} className="text-accent" />
                  <span className="text-xs font-semibold text-accent uppercase tracking-wide">Role</span>
                </div>
                <div className="text-sm font-medium text-primary">Platform Admin</div>
                <div className="text-xs text-secondary mt-0.5">
                  {ADMIN_NAV_ITEMS.length} menu accessible
                </div>
              </div>
            </div>
          )}
        </nav>

        {/* Footer Controls */}
        <div className="border-t border-primary p-4 space-y-3 bg-surface-elevated rounded-b-3xl">
          <button
            type="button"
            onClick={() => setIsDark((prev) => !prev)}
            className={`w-full min-h-[44px] flex items-center justify-start rounded-lg text-secondary hover:bg-surface-hover hover:text-primary ${
              isCollapsed ? 'justify-center p-2.5' : 'px-3 py-2.5 space-x-3'
            } transition-all duration-200`}
            title={isCollapsed ? (isDark ? 'Light Mode' : 'Dark Mode') : undefined}
          >
            <AppIcon name={isDark ? 'Sun' : 'Moon'} size={22} className="flex-shrink-0" />
            {!isCollapsed && (
              <span className="text-sm font-medium">{isDark ? 'Light Mode' : 'Dark Mode'}</span>
            )}
          </button>

          <div className="relative" ref={userMenuRef}>
            <button
              type="button"
              onClick={() => setIsUserMenuOpen((open) => !open)}
              className={`w-full min-h-[44px] flex items-center pt-2 border-t rounded-lg transition-all duration-200 ${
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
              title={isCollapsed ? 'Admin Account' : undefined}
            >
              <AppIcon name="User" size={isCollapsed ? 26 : 22} style={{ color: '#A08A48' }} />
              {!isCollapsed && (
                <div className="flex-1 min-w-0 text-left">
                  <p className={`font-medium text-sm truncate ${isDark ? 'text-slate-100' : 'text-gray-900'}`}>
                    {user?.name || 'Admin Serene X-Core'}
                  </p>
                  <p className={`text-xs truncate ${isDark ? 'text-slate-400' : 'text-gray-500'}`}>
                    {user?.email || 'admin@xcore.local'}
                  </p>
                </div>
              )}
              {!isCollapsed && (
                <AppIcon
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
                  style={{ borderColor: isDark ? 'rgba(148,163,184,.2)' : 'rgba(156,163,175,.3)' }}
                >
                  <div className="flex items-center space-x-3">
                    <AppIcon name="User" size={32} style={{ color: '#A08A48' }} />
                    <div className="flex-1 min-w-0">
                      <p className={`font-semibold text-sm truncate ${isDark ? 'text-slate-100' : 'text-gray-900'}`}>
                        {user?.name || 'Admin Serene X-Core'}
                      </p>
                      <p className={`text-xs truncate ${isDark ? 'text-slate-400' : 'text-gray-600'}`}>
                        {user?.email}
                      </p>
                    </div>
                  </div>
                </div>

                <div className="py-2">
                  <button
                    type="button"
                    onClick={handleLogout}
                    className="w-full flex items-center px-4 py-3 text-left hover:bg-red-500/10 text-red-600 dark:text-red-400 transition-colors"
                  >
                    <AppIcon name="LogOut" size={18} className="mr-3" />
                    <div className="flex-1">
                      <p className="text-sm font-medium">Sign Out</p>
                      <p className="text-xs opacity-75">Sign out from admin portal</p>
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
}
