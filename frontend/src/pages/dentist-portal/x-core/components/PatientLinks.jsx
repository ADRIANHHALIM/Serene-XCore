import React, { useEffect, useState } from 'react';
import { getAccessToken } from '../../../../utils/auth/tokenStorage';
import AppIcon from '../../../../components/AppIcon';

const PIN_STORAGE_PREFIX = 'xcore.patientSharePins.';

const linkFor = (token) => new URL('/share/p_view#' + token, window.location.origin).href;

const formatPin = (pin) => (pin && pin.length === 6 ? `${pin.slice(0, 3)} ${pin.slice(3)}` : pin);

function readStoredPins(studyId) {
  if (typeof window === 'undefined' || !studyId) return {};
  try {
    const raw = window.localStorage.getItem(`${PIN_STORAGE_PREFIX}${studyId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const now = Date.now();
    const cleaned = {};
    for (const [id, entry] of Object.entries(parsed)) {
      if (
        entry
        && typeof entry.pin === 'string'
        && /^[0-9]{6}$/.test(entry.pin)
        && (!entry.expiresAt || Date.parse(entry.expiresAt) > now)
      ) {
        cleaned[id] = entry;
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function writeStoredPins(studyId, map) {
  if (typeof window === 'undefined' || !studyId) return;
  try {
    const key = `${PIN_STORAGE_PREFIX}${studyId}`;
    if (!map || Object.keys(map).length === 0) {
      window.localStorage.removeItem(key);
    } else {
      window.localStorage.setItem(key, JSON.stringify(map));
    }
  } catch {
    // Ignore storage quota or private mode errors
  }
}

const buildInvitation = (share, pin = null) => {
  const expiry = new Date(share.expiresAt).toLocaleString('id-ID');
  const url = linkFor(share.token);
  if (pin) {
    return [
      'Halo, berikut tautan hasil pemeriksaan Anda di Serene X-Core.',
      `PIN akses: ${pin}`,
      `Berlaku hingga ${expiry}. Mohon jangan teruskan kepada orang lain.`,
      '',
      url,
    ].join('\n');
  }
  return [
    'Halo, berikut tautan hasil pemeriksaan Anda di Serene X-Core.',
    `Buka tautan ini dan masukkan PIN 6 digit dari dokter. Berlaku hingga ${expiry}. Mohon jangan teruskan kepada orang lain.`,
    '',
    url,
  ].join('\n');
};

function WhatsAppLogo({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38c1.45.79 3.08 1.21 4.74 1.21 5.46 0 9.91-4.45 9.91-9.91 0-2.65-1.03-5.14-2.9-7.01A9.82 9.82 0 0 0 12.04 2m0 1.67c2.2 0 4.26.86 5.82 2.42a8.2 8.2 0 0 1 2.41 5.83c0 4.54-3.7 8.23-8.24 8.23-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c.01-4.54 3.7-8.24 8.26-8.24m-4.51 3.74c-.19 0-.5.07-.76.36-.26.29-1 .98-1 2.38s1.02 2.76 1.16 2.95c.14.19 2.01 3.07 4.87 4.3.68.29 1.21.47 1.62.6.68.22 1.3.19 1.79.11.55-.08 1.68-.69 1.92-1.35.24-.67.24-1.24.17-1.36-.07-.12-.26-.19-.55-.33-.29-.14-1.68-.83-1.94-.93-.26-.1-.45-.14-.64.14-.19.29-.74.93-.9 1.12-.17.19-.33.21-.62.07-.29-.14-1.21-.45-2.31-1.43-.85-.76-1.43-1.7-1.6-1.99-.17-.29-.02-.44.12-.58.13-.13.29-.33.43-.5.14-.17.19-.29.29-.48.1-.19.05-.36-.02-.5-.07-.14-.64-1.55-.88-2.12-.23-.56-.47-.48-.64-.49z" />
    </svg>
  );
}

function TelegramLogo({ size = 21 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M21.2 4.6c.3-.9-.6-1.6-1.5-1.3L3.1 9.7c-1 .4-.9 1.8.1 2.1l4.1 1.3 1.6 5c.3.8 1.3 1 1.9.4l2.4-2.3 4.3 3.2c.7.5 1.7.1 1.9-.7L21.2 4.6zm-4.1 3.7-6.9 6.2-.5 2.5-1.1-3.5 8.5-5.2z" />
    </svg>
  );
}

function LineLogo({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M19.365 9.863c.349 0 .63.285.63.631 0 .345-.281.63-.63.63H17.61v1.125h1.755c.349 0 .63.283.63.63 0 .344-.281.629-.63.629h-2.386c-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63h2.386c.346 0 .627.285.627.63 0 .349-.281.63-.63.63H17.61v1.125h1.755zm-3.855 3.016c0 .27-.174.51-.432.596-.064.021-.133.031-.199.031-.211 0-.391-.09-.51-.25l-2.443-3.317v2.94c0 .344-.279.629-.631.629-.346 0-.626-.285-.626-.629V8.108c0-.27.173-.51.43-.595.06-.023.136-.033.194-.033.195 0 .375.104.495.254l2.462 3.33V8.108c0-.345.282-.63.63-.63.345 0 .63.285.63.63v4.771zm-5.741 0c0 .344-.282.629-.631.629-.345 0-.627-.285-.627-.629V8.108c0-.345.282-.63.63-.63.346 0 .628.285.628.63v4.771zm-2.466.629H4.917c-.345 0-.63-.285-.63-.629V8.108c0-.345.285-.63.63-.63.348 0 .63.285.63.63v4.141h1.756c.348 0 .629.283.629.63 0 .344-.282.629-.629.629M24 10.314C24 4.943 18.615.572 12 .572S0 4.943 0 10.314c0 4.811 4.27 8.842 10.035 9.608.391.082.923.258 1.058.59.12.301.079.766.038 1.08l-.164 1.02c-.045.301-.24 1.186 1.049.645 1.291-.539 6.916-4.078 9.436-6.975C23.176 14.393 24 12.458 24 10.314" />
    </svg>
  );
}

function GmailLogo({ size = 21 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M3 7.5v10a1.5 1.5 0 0 0 1.5 1.5H6V11.2L3 9V7.5z" />
      <path fill="#34A853" d="M18 19h1.5a1.5 1.5 0 0 0 1.5-1.5v-10V9l-3 2.2V19z" />
      <path fill="#FBBC05" d="M18 11.2V6l3 2.25V9l-3 2.2z" />
      <path fill="#EA4335" d="M6 11.2V6l6 4.5L18 6v5.2l-6 4.5-6-4.5z" />
      <path fill="#C5221F" d="M3 7.5c0-1.2 1.3-1.9 2.3-1.1L6 7v4.2L3 9V7.5z" />
    </svg>
  );
}

function ShareActionTile({ label, icon, tileClass, href, onClick, active = false }) {
  const inner = (
    <>
      <span
        className={`flex h-12 w-12 items-center justify-center rounded-2xl transition-transform duration-150 group-hover:-translate-y-0.5 group-active:scale-95 ${tileClass}`}
      >
        {icon}
      </span>
      <span className={`text-[11px] font-medium leading-tight whitespace-nowrap ${active ? 'text-accent' : 'text-gray-600'}`}>
        {label}
      </span>
    </>
  );

  if (href) {
    return (
      <a
        href={href}
        target={href.startsWith('http') ? '_blank' : undefined}
        rel={href.startsWith('http') ? 'noopener noreferrer' : undefined}
        className="group flex shrink-0 min-w-[60px] flex-col items-center gap-1.5 rounded-xl py-1 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
      >
        {inner}
      </a>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex shrink-0 min-w-[60px] flex-col items-center gap-1.5 rounded-xl py-1 text-center focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent"
    >
      {inner}
    </button>
  );
}

export default function PatientLinks({ studyId }) {
  const [links, setLinks] = useState([]);
  const [pinsById, setPinsById] = useState(() => readStoredPins(studyId));
  const [hours, setHours] = useState(168);
  const [busy, setBusy] = useState(true);
  const [message, setMessage] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const url = '/api/v1/x-core/studies/' + studyId + '/shares/public';

  useEffect(() => {
    setPinsById(readStoredPins(studyId));
  }, [studyId]);

  const updatePins = (updater) => {
    setPinsById((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      writeStoredPins(studyId, next);
      return next;
    });
  };

  const markCopied = (key, notice) => {
    setCopiedKey(key);
    setMessage(notice);
    window.setTimeout(() => {
      setCopiedKey((current) => (current === key ? '' : current));
    }, 2000);
  };

  async function request(method, id = '', signal) {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(url + id, {
        signal,
        method,
        cache: 'no-store',
        headers: { Authorization: 'Bearer ' + getAccessToken(), 'Content-Type': 'application/json' },
        body: method === 'POST' ? JSON.stringify({ patient: true, expiresInHours: hours }) : undefined,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Tautan tidak dapat diproses.');
      if (signal?.aborted) return null;
      if (method === 'GET') {
        const activeLinks = data.shares.filter((s) => s.token.startsWith('p_') && Date.parse(s.expiresAt) > Date.now());
        setLinks(activeLinks);
        const activeIds = new Set(activeLinks.map((s) => String(s.id)));
        updatePins((prev) => {
          const pruned = {};
          for (const [k, v] of Object.entries(prev)) {
            if (activeIds.has(k)) pruned[k] = v;
          }
          return pruned;
        });
      }
      if (method === 'POST') {
        if (!data.share?.pinProtected || !/^[0-9]{6}$/.test(data.pin) || !/^p_[a-f0-9]{64}$/.test(data.share?.token)) {
          throw new Error('Server belum mendukung tautan pasien. Jangan bagikan tautan ini.');
        }
        updatePins((prev) => ({
          ...prev,
          [String(data.share.id)]: { pin: data.pin, expiresAt: data.share.expiresAt },
        }));
        setLinks((current) => [data.share, ...current]);
      }
      if (method === 'DELETE') {
        setLinks((current) => current.filter((s) => s.id !== data.id));
        updatePins((prev) => {
          const next = { ...prev };
          delete next[String(data.id)];
          return next;
        });
      }
      return data;
    } catch (error) {
      if (!signal?.aborted) setMessage(error.message);
      return null;
    } finally {
      if (!signal?.aborted) setBusy(false);
    }
  }

  async function regenerateWithPin(oldShareId) {
    const deleted = await request('DELETE', '/' + oldShareId);
    if (deleted !== null) {
      await request('POST');
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    request('GET', '', controller.signal);
    return () => controller.abort();
  }, [url]); // eslint-disable-line react-hooks/exhaustive-deps

  async function copyText(text, key, notice) {
    try {
      await navigator.clipboard.writeText(text);
      markCopied(key, notice);
    } catch {
      setMessage('Gagal menyalin otomatis. Pilih dan salin teks secara manual.');
    }
  }

  async function nativeShare(share, pin) {
    const text = buildInvitation(share, pin);
    try {
      if (navigator.share) {
        await navigator.share({
          title: 'Hasil Pemeriksaan Serene X-Core',
          text,
          url: linkFor(share.token),
        });
      } else {
        await copyText(text, `msg-${share.id}`, pin ? 'Pesan & PIN disalin.' : 'Pesan disalin.');
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        setMessage('Tidak bisa membuka dialog berbagi. Gunakan salin pesan.');
      }
    }
  }

  return (
    <div className="max-h-[70dvh] overflow-y-auto space-y-4 text-sm text-gray-700">
      <p className="rounded-xl border border-gray-200/80 bg-gray-50 px-3.5 py-2.5 text-xs leading-relaxed text-gray-600">
        Pasien dapat melihat citra, anotasi, segmentasi, dan catatan penanda yang Anda simpan, termasuk pembaruan berikutnya.
      </p>

      <div className="flex items-center gap-2">
        <select
          aria-label="Masa berlaku"
          className="min-h-[44px] grow rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 outline-none focus:border-accent"
          value={hours}
          onChange={(e) => setHours(Number(e.target.value))}
        >
          {[1, 3, 7, 30].map((days) => (
            <option key={days} value={days * 24}>
              Berlaku {days} hari
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={busy}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-accent px-4 py-2 text-sm font-semibold text-white transition hover:bg-accent-hover disabled:opacity-50"
          onClick={() => request('POST')}
        >
          <AppIcon name={busy ? 'Loader2' : 'Link'} size={15} className={busy ? 'animate-spin' : ''} />
          <span>Buat tautan</span>
        </button>
      </div>

      <div className="divide-y divide-gray-200/80">
        {links.map((s) => {
          const pin = pinsById[String(s.id)]?.pin || null;
          const shareText = buildInvitation(s, pin);
          const shareUrl = linkFor(s.token);
          const shareSubject = 'Hasil Pemeriksaan Serene X-Core';
          const whatsappHref = 'https://wa.me/?text=' + encodeURIComponent(shareText);
          const telegramHref = 'https://t.me/share/url?url=' + encodeURIComponent(shareUrl) + '&text=' + encodeURIComponent(shareText.replace('\n\n' + shareUrl, ''));
          const lineHref = 'https://line.me/R/msg/text/?' + encodeURIComponent(shareText);
          const gmailHref = 'https://mail.google.com/mail/?view=cm&fs=1&su=' + encodeURIComponent(shareSubject) + '&body=' + encodeURIComponent(shareText);
          const smsHref = 'sms:?&body=' + encodeURIComponent(shareText);
          const mailHref = 'mailto:?subject=' + encodeURIComponent(shareSubject) + '&body=' + encodeURIComponent(shareText);

          return (
            <div key={s.id} className="py-3.5 first:pt-1">
              {s.pinProtected ? (
                <div className="space-y-3">
                  {/* Per-link PIN display (always visible while stored on this device, or 1-click regenerate for legacy links) */}
                  {pin ? (
                    <div className="flex items-center justify-between gap-3 rounded-2xl border border-accent/25 bg-accent/[0.04] px-3.5 py-2.5">
                      <div>
                        <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">
                          PIN akses pasien (otomatis ikut saat berbagi)
                        </div>
                        <div className="mt-0.5 select-all font-mono text-xl font-bold tracking-[0.2em] text-gray-900">
                          {formatPin(pin)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => copyText(pin, `pin-${s.id}`, 'PIN disalin.')}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 transition hover:border-accent/40 hover:text-accent"
                      >
                        <AppIcon name={copiedKey === `pin-${s.id}` ? 'Check' : 'Copy'} size={13} />
                        <span>{copiedKey === `pin-${s.id}` ? 'Disalin' : 'Salin PIN'}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-900">
                      <span>PIN tautan lama ini tidak tersimpan di perangkat.</span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => regenerateWithPin(s.id)}
                        className="shrink-0 rounded-lg bg-accent px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-accent-hover disabled:opacity-50"
                      >
                        Buat ulang + PIN
                      </button>
                    </div>
                  )}

                  {/* Horizontally scrollable smartphone-gallery style share tray */}
                  <div className="flex items-start gap-2.5 overflow-x-auto pb-1.5">
                    <ShareActionTile
                      label="WhatsApp"
                      href={whatsappHref}
                      tileClass="bg-[#25D366] text-white shadow-sm"
                      icon={<WhatsAppLogo size={22} />}
                    />
                    <ShareActionTile
                      label="Telegram"
                      href={telegramHref}
                      tileClass="bg-[#229ED9] text-white shadow-sm"
                      icon={<TelegramLogo size={21} />}
                    />
                    <ShareActionTile
                      label="LINE"
                      href={lineHref}
                      tileClass="bg-[#06C755] text-white shadow-sm"
                      icon={<LineLogo size={22} />}
                    />
                    <ShareActionTile
                      label="Gmail"
                      href={gmailHref}
                      tileClass="border border-gray-200 bg-white shadow-sm"
                      icon={<GmailLogo size={21} />}
                    />
                    <ShareActionTile
                      label="SMS"
                      href={smsHref}
                      tileClass="bg-[#34C759] text-white shadow-sm"
                      icon={<AppIcon name="MessageCircle" size={20} />}
                    />
                    <ShareActionTile
                      label="Email"
                      href={mailHref}
                      tileClass="border border-gray-200 bg-gray-100 text-gray-700"
                      icon={<AppIcon name="Mail" size={20} />}
                    />
                    <ShareActionTile
                      label={copiedKey === `msg-${s.id}` ? 'Disalin' : 'Salin Pesan'}
                      active={copiedKey === `msg-${s.id}`}
                      onClick={() => copyText(shareText, `msg-${s.id}`, pin ? 'Pesan & PIN disalin.' : 'Pesan disalin.')}
                      tileClass="border border-gray-200 bg-gray-100 text-gray-700"
                      icon={<AppIcon name={copiedKey === `msg-${s.id}` ? 'Check' : 'MessageSquareText'} size={20} />}
                    />
                    <ShareActionTile
                      label={copiedKey === `link-${s.id}` ? 'Disalin' : 'Salin Link'}
                      active={copiedKey === `link-${s.id}`}
                      onClick={() => copyText(shareUrl, `link-${s.id}`, 'Tautan disalin.')}
                      tileClass="border border-gray-200 bg-gray-100 text-gray-700"
                      icon={<AppIcon name={copiedKey === `link-${s.id}` ? 'Check' : 'Link2'} size={20} />}
                    />
                    {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                      <ShareActionTile
                        label="Lainnya"
                        onClick={() => nativeShare(s, pin)}
                        tileClass="bg-gray-900 text-white shadow-sm"
                        icon={<AppIcon name="Share2" size={19} />}
                      />
                    )}
                  </div>

                  {/* Compact URL field */}
                  <div className="flex items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2">
                    <input
                      aria-label="Tautan pasien"
                      className="w-full truncate bg-transparent font-mono text-xs text-gray-700 outline-none"
                      readOnly
                      value={shareUrl}
                      onFocus={(e) => e.target.select()}
                    />
                    <button
                      type="button"
                      aria-label="Salin tautan"
                      onClick={() => copyText(shareUrl, `link-${s.id}`, 'Tautan disalin.')}
                      className="shrink-0 rounded-lg p-1.5 text-gray-500 transition hover:bg-gray-200/70 hover:text-gray-900"
                    >
                      <AppIcon name={copiedKey === `link-${s.id}` ? 'Check' : 'Copy'} size={14} />
                    </button>
                  </div>
                </div>
              ) : (
                <p className="text-xs text-amber-700">Tautan lama dinonaktifkan. Cabut dan buat ulang dengan PIN.</p>
              )}

              <div className="mt-2.5 flex items-center justify-between gap-3">
                <span className="text-[11px] text-gray-500">
                  Berlaku hingga {new Date(s.expiresAt).toLocaleString('id-ID')}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  className="text-xs font-semibold text-rose-600 transition hover:text-rose-700 disabled:opacity-50"
                  onClick={() => request('DELETE', '/' + s.id)}
                >
                  Cabut
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {message && (
        <p role="status" className="text-xs font-medium text-accent">
          {message}
        </p>
      )}
    </div>
  );
}
