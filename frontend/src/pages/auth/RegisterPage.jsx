import React, { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, Clock, Eye, EyeOff, Loader2, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import AuthShell from './AuthShell';

function isCampusEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  const parts = email.split('@');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return false;
  if (/\s/.test(email)) return false;
  const labels = parts[1].split('.');
  if (labels.length < 2) return false;
  const validLabels = labels.every(
    (label) => label.length > 0 && !label.startsWith('-') && !label.endsWith('-') && /^[a-z0-9-]+$/.test(label),
  );
  if (!validLabels) return false;
  const last = labels[labels.length - 1];
  const prev = labels[labels.length - 2];
  if (last === 'edu') return true;
  if (labels.length >= 3 && (prev === 'ac' || prev === 'edu') && /^[a-z]{2}$/.test(last)) {
    return true;
  }
  return false;
}

const DISCLOSURE_VERSION = 'v0.9-draft';

export default function RegisterPage() {
  const { register } = useAuth();
  const navigate = useNavigate();

  const [accountType, setAccountType] = useState('dentist');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [strNumber, setStrNumber] = useState('');
  const [nidn, setNidn] = useState('');
  const [nim, setNim] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [marketingConsent, setMarketingConsent] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [pendingReceipt, setPendingReceipt] = useState(null);

  const isStudent = accountType === 'student';

  const passwordChecks = useMemo(() => ({
    minLength: password.length >= 8,
    hasDigit: /\d/.test(password),
    hasSpecial: /[^A-Za-z0-9\s]/.test(password),
  }), [password]);

  const campusEmailInvalid = isStudent && email.trim().length > 0 && email.includes('@') && !isCampusEmail(email);

  const handleAccountTypeChange = (nextType) => {
    setAccountType(nextType);
    setError('');
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError('');

    const trimmedName = fullName.trim();
    const trimmedEmail = email.trim();

    if (!trimmedName) {
      setError('Nama lengkap wajib diisi.');
      return;
    }

    if (isStudent) {
      if (!isCampusEmail(trimmedEmail)) {
        setError('Pendaftaran mahasiswa wajib menggunakan email kampus resmi (contoh: @student.univ.ac.id atau @univ.edu).');
        return;
      }
      if (nim.trim().length < 4) {
        setError('NIM wajib diisi (minimal 4 karakter).');
        return;
      }
    } else if (strNumber.trim().length < 5) {
      setError('Nomor STR wajib diisi (minimal 5 karakter).');
      return;
    }

    if (!passwordChecks.minLength || !passwordChecks.hasDigit || !passwordChecks.hasSpecial) {
      setError('Password minimal 8 karakter serta wajib mengandung angka (0–9) dan karakter spesial (mis. !@#$%).');
      return;
    }

    if (!privacyAccepted) {
      setError('Centang persetujuan keamanan & privasi data untuk melanjutkan pendaftaran.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        account_type: accountType,
        full_name: trimmedName,
        email: trimmedEmail,
        password,
        privacy_acknowledged: true,
        privacy_policy_version: DISCLOSURE_VERSION,
        terms_version: DISCLOSURE_VERSION,
        marketing_consent: marketingConsent,
        ...(isStudent
          ? { nim: nim.trim() }
          : {
              str_number: strNumber.trim(),
              ...(nidn.trim() ? { nidn: nidn.trim() } : {}),
            }),
      };

      const result = await register(payload);
      if (result?.pendingApproval) {
        setPendingReceipt({
          accountType,
          fullName: result.user?.full_name || trimmedName,
          email: result.user?.email || trimmedEmail,
          strNumber: result.user?.str_number || (!isStudent ? strNumber.trim() : null),
          nidn: result.user?.nidn || (!isStudent && nidn.trim() ? nidn.trim() : null),
          nim: result.user?.nim || (isStudent ? nim.trim() : null),
          message: result.message,
        });
        return;
      }
      navigate('/x-core', { replace: true });
    } catch (err) {
      setError(err.message || 'Registrasi gagal.');
    } finally {
      setSubmitting(false);
    }
  };

  if (pendingReceipt) {
    return (
      <AuthShell
        title="Pendaftaran Diterima"
        subtitle="Akun Anda telah tercatat dan sedang menunggu persetujuan admin."
        footer={
          <>
            Sudah disetujui? <Link to="/login">Masuk sekarang</Link>
          </>
        }
      >
        <div className="xc-auth-pending" role="status" aria-live="polite">
          <div className="xc-auth-pending-badge">
            <Clock size={18} strokeWidth={1.9} aria-hidden="true" />
            <span>Menunggu Persetujuan Admin</span>
          </div>

          <p className="xc-auth-pending-text">
            {pendingReceipt.message || 'Tim admin akan memverifikasi identitas pendaftaran Anda. Setelah disetujui, Anda dapat masuk menggunakan email dan password yang didaftarkan.'}
          </p>

          <dl className="xc-auth-summary">
            <div>
              <dt>Peran</dt>
              <dd>{pendingReceipt.accountType === 'student' ? 'Mahasiswa' : 'Dokter Gigi'}</dd>
            </div>
            <div>
              <dt>Nama lengkap</dt>
              <dd>{pendingReceipt.fullName}</dd>
            </div>
            <div>
              <dt>Email</dt>
              <dd>{pendingReceipt.email}</dd>
            </div>
            {pendingReceipt.strNumber && (
              <div>
                <dt>Nomor STR</dt>
                <dd className="xc-auth-mono">{pendingReceipt.strNumber}</dd>
              </div>
            )}
            {pendingReceipt.nidn && (
              <div>
                <dt>NIDN</dt>
                <dd className="xc-auth-mono">{pendingReceipt.nidn}</dd>
              </div>
            )}
            {pendingReceipt.nim && (
              <div>
                <dt>NIM</dt>
                <dd className="xc-auth-mono">{pendingReceipt.nim}</dd>
              </div>
            )}
          </dl>

          <Link to="/login" className="xc-auth-submit" style={{ textDecoration: 'none' }}>
            Kembali ke Sign In
          </Link>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Hi, Doc!"
      subtitle={
        isStudent
          ? 'Buat akun mahasiswa kedokteran gigi dengan email kampus resmi untuk bergabung di Serene X-Core.'
          : 'Buat akun dokter gigi untuk mulai menganalisis kasus di Serene X-Core.'
      }
      footer={
        <>
          Sudah punya akun? <Link to="/login">Sign In</Link>
        </>
      }
    >
      <div className="xc-auth-role-tabs" role="tablist" aria-label="Pilih jenis akun">
        <button
          type="button"
          role="tab"
          aria-selected={!isStudent}
          className={`xc-auth-role-tab ${!isStudent ? 'is-active' : ''}`}
          onClick={() => handleAccountTypeChange('dentist')}
        >
          Dokter Gigi
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={isStudent}
          className={`xc-auth-role-tab ${isStudent ? 'is-active' : ''}`}
          onClick={() => handleAccountTypeChange('student')}
        >
          Mahasiswa
        </button>
      </div>

      <form onSubmit={handleSubmit} className="xc-auth-form" noValidate>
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
            placeholder={isStudent ? 'Nama lengkap mahasiswa' : 'drg. Adinda Pratama'}
            className="xc-auth-input"
          />
        </div>

        <div className="xc-auth-field">
          <label htmlFor="reg-email">{isStudent ? 'Email Kampus' : 'Email'}</label>
          <input
            id="reg-email"
            name="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder={isStudent ? 'nama@student.univ.ac.id' : 'dokter@klinik.id'}
            aria-invalid={campusEmailInvalid}
            className={`xc-auth-input ${campusEmailInvalid ? 'is-invalid' : ''}`}
          />
          {isStudent && (
            <p className={`xc-auth-hint ${campusEmailInvalid ? 'is-error' : ''}`}>
              {campusEmailInvalid
                ? 'Gunakan email kampus resmi berakhiran .ac.id atau .edu.'
                : 'Wajib menggunakan email institusi kampus resmi (.ac.id / .edu).'}
            </p>
          )}
        </div>

        {!isStudent ? (
          <div className="xc-auth-row-2">
            <div className="xc-auth-field">
              <label htmlFor="reg-str">
                Nomor STR <span className="xc-auth-required">*</span>
              </label>
              <input
                id="reg-str"
                name="str_number"
                type="text"
                required
                value={strNumber}
                onChange={(e) => setStrNumber(e.target.value)}
                placeholder="31.2.2.100.3.21.123456"
                className="xc-auth-input"
              />
            </div>

            <div className="xc-auth-field">
              <label htmlFor="reg-nidn">
                NIDN <span className="xc-auth-optional">(Opsional)</span>
              </label>
              <input
                id="reg-nidn"
                name="nidn"
                type="text"
                value={nidn}
                onChange={(e) => setNidn(e.target.value)}
                placeholder="0012345678"
                className="xc-auth-input"
              />
            </div>
          </div>
        ) : (
          <div className="xc-auth-field">
            <label htmlFor="reg-nim">
              NIM <span className="xc-auth-required">*</span>
            </label>
            <input
              id="reg-nim"
              name="nim"
              type="text"
              required
              value={nim}
              onChange={(e) => setNim(e.target.value)}
              placeholder="Nomor Induk Mahasiswa"
              className="xc-auth-input"
            />
          </div>
        )}

        <div className="xc-auth-field">
          <label htmlFor="reg-password">Password (min. 8 karakter, angka &amp; karakter spesial)</label>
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
              placeholder="Min. 8 karakter, angka & simbol"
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
          <ul className="xc-auth-pw-rules" aria-label="Syarat password">
            <li className={passwordChecks.minLength ? 'is-met' : ''}>
              <Check size={13} strokeWidth={2.4} aria-hidden="true" />
              <span>Minimal 8 karakter</span>
            </li>
            <li className={passwordChecks.hasDigit ? 'is-met' : ''}>
              <Check size={13} strokeWidth={2.4} aria-hidden="true" />
              <span>Mengandung angka (0–9)</span>
            </li>
            <li className={passwordChecks.hasSpecial ? 'is-met' : ''}>
              <Check size={13} strokeWidth={2.4} aria-hidden="true" />
              <span>Mengandung karakter spesial (!@#$…)</span>
            </li>
          </ul>
        </div>

        <div className="xc-auth-disclosure">
          <div className="xc-auth-disclosure-head">
            <ShieldCheck size={16} strokeWidth={2} aria-hidden="true" />
            <span>Pemberitahuan Pemrosesan Data Akun ({DISCLOSURE_VERSION})</span>
          </div>
          <p>
            Data pendaftaran Anda (nama, email, peran, serta {isStudent ? 'NIM dan email kampus' : 'nomor STR dan NIDN bila diisi'})
            disimpan di database server untuk verifikasi akun dan ditinjau oleh admin yang berwenang. Kata sandi
            disimpan sebagai hash Argon2. Nama dan email akun dapat tampil kepada kolaborator yang sah (dokter
            penerima berbagi kasus/studi atau DPJP dan mahasiswa terkait) guna menjalankan alur klinis dan akademik.
            Baca rincian pada{' '}
            <Link to="/privacy">Kebijakan Privasi</Link>,{' '}
            <Link to="/terms">Ketentuan Layanan</Link>, dan{' '}
            <Link to="/data-security">Keamanan Data</Link>.
          </p>
          <label className="xc-auth-consent">
            <input
              type="checkbox"
              checked={privacyAccepted}
              onChange={(e) => setPrivacyAccepted(e.target.checked)}
              required
            />
            <span>
              <strong>Wajib:</strong> Saya memahami pemberitahuan pemrosesan data akun, tinjauan aktivasi oleh admin, serta{' '}
              <Link to="/terms">Ketentuan Layanan</Link> dan <Link to="/privacy">Kebijakan Privasi</Link>.
            </span>
          </label>
          <label className="xc-auth-consent xc-auth-consent-optional">
            <input
              type="checkbox"
              checked={marketingConsent}
              onChange={(e) => setMarketingConsent(e.target.checked)}
            />
            <span>
              <strong>Opsional:</strong> Saya bersedia menerima informasi pembaruan fitur atau edukasi Serene X-Core melalui email (dapat ditarik kapan saja).
            </span>
          </label>
        </div>

        {error && (
          <div role="alert" className="xc-auth-error">
            {error}
          </div>
        )}

        <button type="submit" disabled={submitting} className="xc-auth-submit">
          {submitting && <Loader2 size={16} className="animate-spin" />}
          <span>
            {submitting
              ? 'Mengirim pendaftaran...'
              : isStudent
                ? 'Daftar Akun Mahasiswa'
                : 'Daftar Akun Dokter Gigi'}
          </span>
        </button>
      </form>
    </AuthShell>
  );
}
