import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, EyeOff, Loader2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import AuthShell from './AuthShell';

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState('');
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
      await register({
        full_name: fullName.trim(),
        email: email.trim(),
        password,
      });
      navigate('/x-core', { replace: true });
    } catch (err) {
      setError(err.message || 'Registrasi gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Hi, Doc!"
      subtitle="Buat akun dokter gigi untuk mulai menganalisis kasus di Serene X-Core."
      footer={
        <>
          Sudah punya akun? <Link to="/login">Sign In</Link>
        </>
      }
    >
      <form onSubmit={handleSubmit} className="xc-auth-form">
        <div className="xc-auth-field">
          <label htmlFor="reg-name">Nama lengkap</label>
          <input
            id="reg-name"
            name="full_name"
            type="text"
            required
            autoComplete="name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="drg. Adinda Pratama"
            className="xc-auth-input"
          />
        </div>

        <div className="xc-auth-field">
          <label htmlFor="reg-email">Email</label>
          <input
            id="reg-email"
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
          <label htmlFor="reg-password">Password (min. 8 karakter)</label>
          <div className="xc-auth-input-wrap">
            <input
              id="reg-password"
              name="password"
              type={showPassword ? 'text' : 'password'}
              required
              minLength={8}
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimal 8 karakter"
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
          <span>{submitting ? 'Membuat akun...' : 'Buat Akun Dentist'}</span>
        </button>
      </form>
    </AuthShell>
  );
}
