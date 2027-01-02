import React from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { ToastProvider } from './contexts/ToastContext';
import RouteErrorBoundary from './components/RouteErrorBoundary';
import PageLoader from './components/PageLoader';
import { resolveEmbedPermissions } from './utils/auth/embedSession.mjs';
import { getDefaultPortalPath, isPlatformAdminUser } from './utils/clinicRoles';

import DentistPortalLayout from './pages/dentist-portal/ui/DentistPortalLayout';
import XCore from './pages/dentist-portal/x-core';

const loadViewer3D = () => import('./pages/dentist-portal/x-core/components/Viewer3D');
const loadAnalysisWorkspace = () => import('./pages/dentist-portal/x-core/workspace/AnalysisWorkspace');

function preloadClinicalRouteChunks(pathname = '') {
  const path = String(pathname || '').toLowerCase();
  if (path.startsWith('/x-core/workstation')) {
    void loadViewer3D();
    void loadAnalysisWorkspace();
  }
}

const ScanPage = React.lazy(() => import('./pages/dentist-portal/scan/ScanPage'));
const MobileScanPage = React.lazy(() => import('./pages/dentist-portal/scan/MobileScanPage'));

const Landing = React.lazy(() => import('./pages/Landing'));
const LoginPage = React.lazy(() => import('./pages/auth/LoginPage'));
const RegisterPage = React.lazy(() => import('./pages/auth/RegisterPage'));
const LegalDocumentPage = React.lazy(() => import('./pages/legal/LegalDocumentPage'));

const SharedStudyView = React.lazy(() => import('./pages/dentist-portal/x-core/SharedStudyView'));

const StudentApprovalsPage = React.lazy(() => import('./pages/dentist-portal/x-core/StudentApprovalsPage'));

const AdminPortalLayout = React.lazy(() => import('./pages/admin/AdminPortalLayout'));
const AdminOverviewPage = React.lazy(() => import('./pages/admin/AdminOverviewPage'));
const AdminRegistrationsPage = React.lazy(() => import('./pages/admin/AdminRegistrationsPage'));
const AdminUsersPage = React.lazy(() => import('./pages/admin/AdminUsersPage'));
const AdminStudiesPage = React.lazy(() => import('./pages/admin/AdminStudiesPage'));
const AdminStoragePage = React.lazy(() => import('./pages/admin/AdminStoragePage'));
const AdminAiUsagePage = React.lazy(() => import('./pages/admin/AdminAiUsagePage'));
const AdminActivityPage = React.lazy(() => import('./pages/admin/AdminActivityPage'));
const AdminSystemHealthPage = React.lazy(() => import('./pages/admin/AdminSystemHealthPage'));
const AdminAuditLogsPage = React.lazy(() => import('./pages/admin/AdminAuditLogsPage'));

function ProtectedRoute({ children }) {
  const { isAuthenticated, isEmbedMode, embedAuthError, authNetworkError, loading, user, refreshProfile } = useAuth();
  const location = useLocation();

  React.useEffect(() => {
    preloadClinicalRouteChunks(location.pathname);
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle(
        'xcore-ws-route',
        location.pathname.toLowerCase().startsWith('/x-core/workstation'),
      );
    }
  }, [location.pathname]);

  if (loading) {
    return null;
  }
  if (!isAuthenticated && authNetworkError && !isEmbedMode) {
    return (
      <PageLoader
        error
        title="Koneksi Pemeriksaan Sesi Terputus"
        subtitle={authNetworkError}
        scope="Portal Klinis"
        onRetry={refreshProfile}
        retryLabel="Coba Lagi"
        secondaryAction={{ label: 'Halaman Masuk', href: '/login' }}
      />
    );
  }
  if (!isAuthenticated) {
    if (isEmbedMode) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-slate-100">
          <div className="max-w-md rounded-2xl border border-amber-500/30 bg-slate-900/90 p-6 text-center shadow-2xl">
            <p className="text-xs font-mono uppercase tracking-wider text-amber-300">
              Embed Session Expired
            </p>
            <h1 className="mt-2 text-base font-semibold text-white">
              Sesi X-Core Embed Kedaluwarsa
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-slate-300">
              {embedAuthError || 'Token embed sudah kedaluwarsa atau tidak valid. Muat ulang panel ini dari aplikasi utama (SereneApps) untuk mendapatkan token baru.'}
            </p>
          </div>
        </div>
      );
    }
    const from = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/login" state={{ from }} replace />;
  }
  if (!isEmbedMode && isPlatformAdminUser(user)) {
    return <Navigate to="/admin/overview" replace />;
  }
  return children;
}

function AdminRoute({ children }) {
  const { isAuthenticated, authNetworkError, loading, user, refreshProfile } = useAuth();
  const location = useLocation();
  if (loading) {
    return null;
  }
  if (!isAuthenticated && authNetworkError) {
    return (
      <PageLoader
        error
        title="Koneksi Portal Admin Terputus"
        subtitle={authNetworkError}
        scope="Portal Admin"
        onRetry={refreshProfile}
        retryLabel="Coba Lagi"
        secondaryAction={{ label: 'Halaman Masuk', href: '/login' }}
      />
    );
  }
  if (!isAuthenticated) {
    const from = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to="/login" state={{ from }} replace />;
  }
  if (!isPlatformAdminUser(user)) {
    return <Navigate to="/x-core" replace />;
  }
  return children;
}

function GuestOnlyRoute({ children }) {
  const { isAuthenticated, loading, user } = useAuth();
  const location = useLocation();
  if (loading) {
    return null;
  }
  if (isAuthenticated) {
    const defaultPath = getDefaultPortalPath(user);
    const from = location.state?.from;
    const canUseFrom = from
      && from !== '/login'
      && from !== '/register'
      && (!isPlatformAdminUser(user) || from.startsWith('/admin'));
    return <Navigate to={canUseFrom ? from : defaultPath} replace />;
  }
  return children;
}

function Home() {
  const { isAuthenticated, isEmbedMode } = useAuth();
  const [searchParams] = useSearchParams();

  // Preserve SereneApps iframe embed entry on root `/`
  if (isEmbedMode) {
    return <ProtectedRoute><WorkspaceEntry /></ProtectedRoute>;
  }

  // Backward-compatibility redirect for legacy `/?studyId=...` deep links
  const legacyStudyId = searchParams.get('studyId');
  if (legacyStudyId && isAuthenticated) {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.delete('studyId');
    const qs = nextParams.toString();
    const targetBase = searchParams.get('seriesUid')
      ? `/x-core/workstation/${encodeURIComponent(legacyStudyId)}`
      : `/x-core/studies/${encodeURIComponent(legacyStudyId)}`;
    return <Navigate to={qs ? `${targetBase}?${qs}` : targetBase} replace />;
  }

  return <Landing />;
}

function WorkspaceEntry({ section = 'gallery', withLayout = true }) {
  const { isEmbedMode, embedScope } = useAuth();
  const permissions = resolveEmbedPermissions(isEmbedMode, embedScope);
  return <XCore section={section} withLayout={withLayout} readOnly={permissions.isReadOnly} allowUpload={permissions.canUpload} />;
}

function FallbackRoute() {
  const { isAuthenticated, loading, user } = useAuth();
  if (loading) {
    return null;
  }
  return <Navigate to={isAuthenticated ? getDefaultPortalPath(user) : '/'} replace />;
}

export default function App() {
  return (
    <LanguageProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <RouteErrorBoundary>
            <React.Suspense fallback={null}>
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/privacy" element={<LegalDocumentPage docKey="privacy" />} />
              <Route path="/terms" element={<LegalDocumentPage docKey="terms" />} />
              <Route path="/clinical-disclaimer" element={<LegalDocumentPage docKey="clinical-disclaimer" />} />
              <Route path="/data-security" element={<LegalDocumentPage docKey="data-security" />} />
              <Route path="/data-retention" element={<LegalDocumentPage docKey="data-retention" />} />
              <Route path="/subprocessors" element={<LegalDocumentPage docKey="subprocessors" />} />
              <Route
                path="/login"
                element={
                  <GuestOnlyRoute>
                    <LoginPage />
                  </GuestOnlyRoute>
                }
              />
              <Route
                path="/register"
                element={
                  <GuestOnlyRoute>
                    <RegisterPage />
                  </GuestOnlyRoute>
                }
              />
              {import.meta.env.DEV && (
                <Route path="/scan/mobile" element={<ProtectedRoute><MobileScanPage /></ProtectedRoute>} />
              )}
              <Route path="/share/:token" element={<SharedStudyView />} />
              <Route
                element={
                  <ProtectedRoute>
                    <DentistPortalLayout />
                  </ProtectedRoute>
                }
              >
                <Route path="/x-core" element={<WorkspaceEntry section="gallery" withLayout={false} />} />
                <Route path="/x-core/studies/:studyId" element={<WorkspaceEntry section="study" withLayout={false} />} />
                <Route path="/x-core/studies/:studyId/captures" element={<WorkspaceEntry section="captures" withLayout={false} />} />
                <Route path="/x-core/workstation/:studyId" element={<WorkspaceEntry section="workstation" withLayout={false} />} />
                {import.meta.env.DEV && <Route path="/scan" element={<ScanPage />} />}
                <Route path="/student-approvals" element={<StudentApprovalsPage />} />
              </Route>
              <Route
                path="/admin"
                element={
                  <AdminRoute>
                    <AdminPortalLayout />
                  </AdminRoute>
                }
              >
                <Route index element={<Navigate to="/admin/overview" replace />} />
                <Route path="overview" element={<AdminOverviewPage />} />
                <Route path="registrations" element={<AdminRegistrationsPage />} />
                <Route path="users" element={<AdminUsersPage />} />
                <Route path="studies" element={<AdminStudiesPage />} />
                <Route path="storage" element={<AdminStoragePage />} />
                <Route path="ai-usage" element={<AdminAiUsagePage />} />
                <Route path="activity" element={<AdminActivityPage />} />
                <Route path="system-health" element={<AdminSystemHealthPage />} />
                <Route path="audit-logs" element={<AdminAuditLogsPage />} />
              </Route>
              <Route path="*" element={<FallbackRoute />} />
            </Routes>
            </React.Suspense>
            </RouteErrorBoundary>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </LanguageProvider>
  );
}
