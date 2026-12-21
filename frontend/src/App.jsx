import React from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AuthProvider, useAuth } from './contexts/AuthContext';
import { LanguageProvider } from './contexts/LanguageContext';
import { ToastProvider } from './contexts/ToastContext';
import LoginPage from './pages/auth/LoginPage';
import RegisterPage from './pages/auth/RegisterPage';
import XCore from './pages/dentist-portal/x-core';
import SharedStudyView from './pages/dentist-portal/x-core/SharedStudyView';
import StudentApprovalsPage from './pages/dentist-portal/x-core/StudentApprovalsPage';
import { resolveEmbedPermissions } from './utils/auth/embedSession.mjs';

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
              <Route
                path="/"
                element={
                  <ProtectedRoute>
                    <WorkspaceEntry />
                  </ProtectedRoute>
                }
              />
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
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </LanguageProvider>
  );
}
