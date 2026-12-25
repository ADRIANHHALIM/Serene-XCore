import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { ToastProvider } from './contexts/ToastContext';
import Landing from './pages/Landing';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import { resolveEmbedPermissions } from './utils/auth/embedSession.mjs';

const XCore = React.lazy(() => import('./pages/dentist-portal/x-core'));

const SharedStudyView = React.lazy(() => import('./pages/dentist-portal/x-core/SharedStudyView'));

const StudentApprovalsPage = React.lazy(() => import('./pages/dentist-portal/x-core/StudentApprovalsPage'));

function ProtectedRoute({ children }) {
  const { isAuthenticated, isEmbedMode, embedAuthError, loading } = useAuth();
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 text-sm text-slate-400">
        Memuat sesi X-Core...
      </div>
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
    return <Navigate to="/login" replace />;
  }
  return children;
}

function GuestOnlyRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return null;
  if (isAuthenticated) {
    return <Navigate to="/" replace />;
  }
  return children;
}

function Home() {
  const { loading, isAuthenticated, isEmbedMode } = useAuth();
  if (!loading && !isAuthenticated && !isEmbedMode) return <Landing />;
  return <ProtectedRoute><WorkspaceEntry /></ProtectedRoute>;
}

function WorkspaceEntry() {
  const { isEmbedMode, embedScope } = useAuth();
  const permissions = resolveEmbedPermissions(isEmbedMode, embedScope);
  return <XCore readOnly={permissions.isReadOnly} allowUpload={permissions.canUpload} />;
}

export default function App() {
  return (
    <LanguageProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
            <React.Suspense fallback={<p>Memuat X-Core…</p>}>
            <Routes>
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
              <Route path="/share/:token" element={<SharedStudyView />} />
              <Route path="/" element={<Home />} />
              <Route
              path="/student-approvals"
              element={
                <ProtectedRoute>
                  <StudentApprovalsPage />
                </ProtectedRoute>
              }
            />
            <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
            </React.Suspense>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </LanguageProvider>
  );
}
