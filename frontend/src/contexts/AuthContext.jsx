import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  clearTokens,
  enableEmbedSession,
  getAccessToken,
  isEmbedSession,
  setTokens,
} from '../utils/auth/tokenStorage';
import {
  EMBED_SESSION_EXPIRED_EVENT,
  classifyAuthFailure,
  parseEmbedUrlParams,
} from '../utils/auth/embedSession.mjs';
import { clearClinicalClientCache } from '../utils/auth/clearClinicalCache.mjs';
import { clearPortalDataCache } from '../utils/portalDataCache.mjs';
import { clearTyped } from '../pages/dentist-portal/x-core/workspace/state/typedReportStore.mjs';
import { API_BASE_URL } from '../config/api';

const clearAllMemoryCaches = () => {
  clearTyped();
  clearPortalDataCache();
};

const AuthContext = createContext(null);
const AUTH_ME_TIMEOUT_MS = 12000;
const SESSION_PROFILE_KEY = 'xcore.auth.sessionProfile';

function readCachedSessionProfile() {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_PROFILE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.user ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedSessionProfile(data) {
  if (typeof window === 'undefined') return;
  try {
    if (!data?.user) {
      window.sessionStorage.removeItem(SESSION_PROFILE_KEY);
      return;
    }
    window.sessionStorage.setItem(SESSION_PROFILE_KEY, JSON.stringify({
      user: data.user,
      memberships: data.memberships || [],
      storageQuota: data.storageQuota || data.storage_quota || null,
    }));
  } catch {
    // Ignore storage quota or private mode errors
  }
}

function bootstrapEmbedFromUrl() {
  if (typeof window === 'undefined') {
    return { embedMode: false, embedPatientRef: null, embedStudyId: null, embedCaseId: null };
  }
  const parsed = parseEmbedUrlParams(window.location.search, isEmbedSession());
  if (parsed.isEmbed) {
    enableEmbedSession(parsed.embedToken || '');
  }
  if (parsed.urlDirty) {
    const cleanUrl = `${window.location.pathname}${parsed.cleanSearch}${window.location.hash}`;
    window.history.replaceState({}, document.title, cleanUrl);
  }

  return {
    embedMode: parsed.isEmbed,
    embedPatientRef: parsed.patientRef,
    embedStudyId: parsed.studyId,
    embedCaseId: parsed.caseId,
  };
}

function normalizeUserPayload(data) {
  if (!data?.user) return null;
  const memberships = data.memberships || [];
  return {
    ...data.user,
    name: data.user.full_name || data.user.name || data.user.email,
    roles: [...new Set([...(data.user.roles || []), ...memberships.map((m) => m.role)])],
    memberships,
  };
}

export const AuthProvider = ({ children }) => {
  const [embedState] = useState(bootstrapEmbedFromUrl);
  const initialCachedSession = useMemo(() => {
    if (embedState.embedMode || !getAccessToken()) return null;
    return readCachedSessionProfile();
  }, [embedState.embedMode]);

  const [user, setUser] = useState(() => normalizeUserPayload(initialCachedSession));
  const [memberships, setMemberships] = useState(() => initialCachedSession?.memberships || []);
  const [activeClinicId, setActiveClinicId] = useState(() => initialCachedSession?.memberships?.[0]?.clinic_id || null);
  const [storageQuota, setStorageQuota] = useState(() => initialCachedSession?.storageQuota || null);
  const [embedScope, setEmbedScope] = useState(null);
  const [embedAuthError, setEmbedAuthError] = useState(null);
  const [authNetworkError, setAuthNetworkError] = useState(null);
  const [loading, setLoading] = useState(() => !initialCachedSession);

  const applySessionPayload = useCallback((data) => {
    const normalized = normalizeUserPayload(data);
    const list = data?.memberships || [];
    setUser(normalized);
    setMemberships(list);
    setActiveClinicId((prev) => prev || data?.embed_scope?.clinic_id || list[0]?.clinic_id || null);
    setStorageQuota(data?.storageQuota || data?.storage_quota || null);
    setEmbedScope(data?.embed_scope || null);
    setEmbedAuthError(null);
    setAuthNetworkError(null);
    if (!embedState.embedMode) {
      writeCachedSessionProfile(data);
    }
    return normalized;
  }, [embedState.embedMode]);

  const refreshProfile = useCallback(async ({ silent = false } = {}) => {
    const token = getAccessToken();
    if (!token) {
      writeCachedSessionProfile(null);
      setUser(null);
      setMemberships([]);
      setActiveClinicId(null);
      setStorageQuota(null);
      setEmbedScope(null);
      setAuthNetworkError(null);
      if (embedState.embedMode) {
        setEmbedAuthError(classifyAuthFailure({ isEmbedMode: true, status: 401 }).message);
      }
      setLoading(false);
      return null;
    }

    if (!silent) {
      setLoading(true);
    }
    setAuthNetworkError(null);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), AUTH_ME_TIMEOUT_MS);

    try {
      const response = await fetch(`${API_BASE_URL}/api/v1/auth/me`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          clearTokens();
          writeCachedSessionProfile(null);
          clearClinicalClientCache({ onClearMemory: clearAllMemoryCaches });
          setUser(null);
          setMemberships([]);
          setActiveClinicId(null);
          setStorageQuota(null);
          setEmbedScope(null);
          if (embedState.embedMode) {
            setEmbedAuthError(classifyAuthFailure({ isEmbedMode: true, status: response.status }).message);
          }
          return null;
        }
        if (!silent) {
          setAuthNetworkError(`Server belum merespons pemeriksaan sesi (kode ${response.status}). Silakan coba lagi.`);
        }
        return null;
      }
      const data = await response.json();
      return applySessionPayload(data);
    } catch (err) {
      if (!silent) {
        const isTimeout = err?.name === 'AbortError';
        setAuthNetworkError(
          isTimeout
            ? 'Pemeriksaan sesi melebihi batas waktu karena sinyal lambat. Sesi Anda tetap tersimpan—silakan coba lagi.'
            : 'Koneksi ke server terputus saat memeriksa sesi. Periksa sinyal Anda lalu coba lagi.',
        );
      }
      return null;
    } finally {
      window.clearTimeout(timeoutId);
      setLoading(false);
    }
  }, [applySessionPayload, embedState.embedMode]);

  useEffect(() => {
    refreshProfile({ silent: Boolean(initialCachedSession) });
  }, [refreshProfile, initialCachedSession]);

  useEffect(() => {
    if (!embedState.embedMode || typeof window === 'undefined') return undefined;
    const handleEmbedExpired = (event) => {
      setUser(null);
      setEmbedScope(null);
      setEmbedAuthError(
        event?.detail?.message
        || classifyAuthFailure({ isEmbedMode: true, status: 401 }).message,
      );
    };
    window.addEventListener(EMBED_SESSION_EXPIRED_EVENT, handleEmbedExpired);
    return () => window.removeEventListener(EMBED_SESSION_EXPIRED_EVENT, handleEmbedExpired);
  }, [embedState.embedMode]);

  const login = useCallback(
    async ({ email, password }) => {
      const response = await fetch(`${API_BASE_URL}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Email atau password tidak valid.');
      }
      const accessToken = data.accessToken || data.token;
      clearClinicalClientCache({ onClearMemory: clearAllMemoryCaches });
      setTokens({ accessToken });
      return applySessionPayload(data);
    },
    [applySessionPayload],
  );

  const register = useCallback(
    async (payload) => {
      const response = await fetch(`${API_BASE_URL}/api/v1/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(data.error || 'Registrasi gagal.');
      }
      const accessToken = data.accessToken || data.token;
      if (data.pendingApproval || !accessToken) {
        return {
          pendingApproval: true,
          registrationStatus: data.registrationStatus || 'pending',
          message: data.message || 'Pendaftaran berhasil dikirim dan menunggu persetujuan admin.',
          user: data.user || null,
        };
      }
      clearClinicalClientCache({ onClearMemory: clearAllMemoryCaches });
      setTokens({ accessToken });
      return applySessionPayload(data);
    },
    [applySessionPayload],
  );

  const logout = useCallback(() => {
    clearTokens();
    clearClinicalClientCache({ onClearMemory: clearAllMemoryCaches });
    setUser(null);
    setMemberships([]);
    setActiveClinicId(null);
    setStorageQuota(null);
    setEmbedScope(null);
    setAuthNetworkError(null);
  }, []);

  const activeClinic = useMemo(
    () => memberships.find((m) => m.clinic_id === activeClinicId) || memberships[0] || null,
    [memberships, activeClinicId],
  );

  const value = useMemo(
    () => ({
      user,
      memberships,
      activeClinic,
      setActiveClinicId,
      storageQuota,
      embedScope,
      embedAuthError,
      authNetworkError,
      isEmbedMode: embedState.embedMode,
      embedPatientRef: embedState.embedPatientRef,
      embedStudyId: embedState.embedStudyId,
      embedCaseId: embedState.embedCaseId,
      loading,
      isAuthenticated: Boolean(user),
      refreshProfile,
      login,
      register,
      logout,
    }),
    [
      user,
      memberships,
      activeClinic,
      storageQuota,
      embedScope,
      embedAuthError,
      authNetworkError,
      embedState,
      loading,
      refreshProfile,
      login,
      register,
      logout,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within AuthProvider');
  }
  return ctx;
};
