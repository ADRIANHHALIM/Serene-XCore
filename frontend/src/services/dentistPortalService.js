import { getAccessToken } from '../utils/auth/tokenStorage';
import { API_BASE_URL } from '../config/api';

function normalizePatient(p) {
  return {
    ...p,
    name: p.full_name || p.name || 'Pasien tanpa nama',
    patientCode: p.mrn || p.external_patient_ref || String(p.id),
    code: p.mrn || String(p.id),
  };
}

export async function getDentistPatients({ search = '', limit = 20, offset = 0 } = {}) {
  const params = new URLSearchParams();
  if (search) params.set('q', search);
  params.set('limit', String(limit));
  params.set('offset', String(offset));

  const token = getAccessToken();
  const response = await fetch(`${API_BASE_URL}/api/v1/patients?${params.toString()}`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (!response.ok) {
    const err = new Error('Gagal memuat daftar pasien.');
    err.response = { status: response.status };
    throw err;
  }

  const data = await response.json();
  const raw = Array.isArray(data) ? data : data.patients || data.items || [];
  const patients = raw.map(normalizePatient);

  return { patients, total: data.total ?? patients.length };
}

export async function createDentistPatient({
  full_name,
  mrn = null,
  date_of_birth = null,
  gender = null,
}) {
  const token = getAccessToken();
  const response = await fetch(`${API_BASE_URL}/api/v1/patients`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      full_name: full_name.trim(),
      mrn: mrn?.trim() || null,
      date_of_birth: date_of_birth || null,
      gender: gender || null,
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Gagal menambahkan pasien baru.');
  }

  return normalizePatient(data.patient || data);
}
