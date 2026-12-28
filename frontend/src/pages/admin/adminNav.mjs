export const ADMIN_NAV_ITEMS = [
  {
    id: 'overview',
    path: '/admin/overview',
    label: 'Overview',
    subtitle: 'Platform Metrics & Trends',
    icon: 'LayoutDashboard',
  },
  {
    id: 'registrations',
    path: '/admin/registrations',
    label: 'Registration',
    subtitle: 'Account Verification & Approval',
    icon: 'UserCheck',
    hasPendingBadge: true,
  },
  {
    id: 'users',
    path: '/admin/users',
    label: 'User Management',
    subtitle: 'Dentist & Student Accounts',
    icon: 'Users',
  },
  {
    id: 'studies',
    path: '/admin/studies',
    label: 'Study Management',
    subtitle: 'CBCT & 2D Study Monitoring',
    icon: 'FolderKanban',
  },
  {
    id: 'storage',
    path: '/admin/storage',
    label: 'Storage Management',
    subtitle: 'Quotas, Disk & Volume Cache',
    icon: 'HardDrive',
  },
  {
    id: 'ai-usage',
    path: '/admin/ai-usage',
    label: 'AI Usage',
    subtitle: 'Copilot Tokens & Cost Monitor',
    icon: 'Sparkles',
  },
  {
    id: 'activity',
    path: '/admin/activity',
    label: 'Activity',
    subtitle: 'Platform Events & Submissions',
    icon: 'Activity',
  },
  {
    id: 'system-health',
    path: '/admin/system-health',
    label: 'System Health',
    subtitle: 'API, DB, Storage & Services',
    icon: 'HeartPulse',
  },
  {
    id: 'audit-logs',
    path: '/admin/audit-logs',
    label: 'Audit Logs',
    subtitle: 'Administrative Action Trail',
    icon: 'ScrollText',
  },
];

export function resolveActiveAdminNav(pathname) {
  const path = String(pathname || '');
  return ADMIN_NAV_ITEMS.find((item) => path === item.path || path.startsWith(`${item.path}/`))
    || ADMIN_NAV_ITEMS[0];
}
