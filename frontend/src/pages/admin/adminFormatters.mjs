const KIB = 1024;
const MIB = 1024 * 1024;
const GIB = 1024 * 1024 * 1024;
const TIB = 1024 * 1024 * 1024 * 1024;

export function formatBytes(bytes, { decimals = 2 } = {}) {
  if (bytes === null || bytes === undefined || Number.isNaN(Number(bytes))) {
    return 'Tidak tersedia';
  }
  const num = Number(bytes);
  if (!Number.isFinite(num) || num < 0) return 'Tidak tersedia';
  if (num === 0) return '0 B';
  if (num >= TIB) return `${(num / TIB).toFixed(decimals)} TiB`;
  if (num >= GIB) return `${(num / GIB).toFixed(decimals)} GiB`;
  if (num >= MIB) return `${(num / MIB).toFixed(decimals)} MiB`;
  if (num >= KIB) return `${(num / KIB).toFixed(1)} KiB`;
  return `${Math.round(num)} B`;
}

export function formatInteger(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return '—';
  }
  return new Intl.NumberFormat('id-ID').format(Math.trunc(Number(value)));
}

export function formatPercent(part, total, { decimals = 1 } = {}) {
  const p = Number(part);
  const t = Number(total);
  if (!Number.isFinite(p) || !Number.isFinite(t) || t <= 0) return '0%';
  return `${((p / t) * 100).toFixed(decimals)}%`;
}

export function formatDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatDateTime(value) {
  if (!value) return 'Belum pernah';
  const d = new Date(value);
  return Number.isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
}

export function formatShortDay(isoDate) {
  if (!isoDate) return '';
  const d = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return String(isoDate);
  return d.toLocaleDateString('id-ID', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
}

export function formatUsd(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return 'Tidak diketahui';
  }
  const num = Number(value);
  if (!Number.isFinite(num)) return 'Tidak diketahui';
  return `$${num.toFixed(4)}`;
}
