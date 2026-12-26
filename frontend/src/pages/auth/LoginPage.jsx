import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { getDefaultPortalPath, isPlatformAdminUser } from '../../utils/clinicRoles';
import AuthShell from './AuthShell';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const signedInUser = await login({ email: email.trim(), password });
      const defaultPath = getDefaultPortalPath(signedInUser);
      const from = location.state?.from;
      const canUseFrom = from
        && from !== '/login'
        && from !== '/register'
        && (!isPlatformAdminUser(signedInUser) || from.startsWith('/admin'));
      navigate(canUseFrom ? from : defaultPath, { replace: true });
    } catch (err) {
      setError(err.message || 'Gagal masuk ke X-Core.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Hi, Doc!"
      subtitle="Masuk untuk membuka ruang kerja radiografi & CBCT Anda."
      footer={
        <>
          Belum memiliki akun? <Link to="/register">Daftar X-Core</Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="xc-auth-form">
        <div className="xc-auth-field">
          <label htmlFor="login-email">Email</label>
          <input
            id="login-email"
            name="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="dokter@klinik.id"
            className="xc-auth-input"
          />
        </div>

        <div className="xc-auth-field">
          <label htmlFor="login-password">Password</label>
          <div className="xc-auth-input-wrap">
            <input
              id="login-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Masukkan password"
              className="xc-auth-input has-toggle"
            />
            <button
              type="button"
              className="xc-auth-eye"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
              aria-pressed={showPassword}
            >
              {showPassword ? <EyeOff size={18} strokeWidth={1.8} /> : <Eye size={18} strokeWidth={1.8} />}
            </button>
          </div>
        </div>

        {error && (
          <div role="alert" className="xc-auth-error">
            {error}
          </div>
        )}

        <button type="submit" disabled={submitting} className="xc-auth-submit">
          {submitting && <Loader2 size={16} className="animate-spin" />}
          <span>{submitting ? 'Memverifikasi...' : 'Sign In'}</span>
        </button>
      </form>
    </AuthShell>
  );
}
