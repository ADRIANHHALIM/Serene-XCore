import React, { useEffect, useState } from 'react';
import Icon from '../../../components/AppIcon';
import {
  createDentistPatient,
  getDentistPatients,
} from '../../../services/dentistPortalService';

const EMPTY_NEW_PATIENT = {
  full_name: '',
  mrn: '',
  date_of_birth: '',
  gender: '',
};

const PatientSearchPicker = ({ selectedPatient, onSelect }) => {
  const [query, setQuery] = useState('');
  const [patients, setPatients] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [showAddForm, setShowAddForm] = useState(false);
  const [newPatient, setNewPatient] = useState(EMPTY_NEW_PATIENT);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState('');

  useEffect(() => {
    let cancelled = false;
    const timeoutId = setTimeout(async () => {
      setLoading(true);
      setError('');
      try {
        const response = await getDentistPatients({
          ...(query.trim() ? { search: query.trim() } : {}),
          limit: 20,
          sortBy: 'lastVisit',
          sortOrder: 'desc',
        });
        if (!cancelled) setPatients(response.patients || []);
      } catch (requestError) {
        if (!cancelled) {
          setError(
            requestError.response?.data?.error?.message
              || 'Pencarian pasien tidak tersedia.',
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, query.trim() ? 250 : 0);

    return () => {
      cancelled = true;
      clearTimeout(timeoutId);
    };
  }, [query]);

  const handleCreatePatient = async (event) => {
    event.preventDefault();
    if (!newPatient.full_name.trim()) {
      setCreateError('Nama lengkap pasien wajib diisi.');
      return;
    }
    setCreating(true);
    setCreateError('');
    try {
      const created = await createDentistPatient(newPatient);
      setPatients((prev) => [created, ...prev.filter((p) => String(p.id) !== String(created.id))]);
      onSelect?.(created);
      setNewPatient(EMPTY_NEW_PATIENT);
      setShowAddForm(false);
    } catch (err) {
      setCreateError(err.message || 'Gagal menambahkan pasien baru.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div>
      <div className="flex items-center gap-2">
        <label
          htmlFor="specialist-patient-search"
          className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-primary/15 bg-surface-elevated px-3 py-2"
        >
          <Icon name="Search" size={16} className="text-muted" />
          <input
            id="specialist-patient-search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPatients([]);
              onSelect?.(null);
            }}
            placeholder="Cari nama, MRN, atau kode pasien"
            aria-label="Cari pasien"
            className="min-w-0 flex-1 bg-transparent text-sm text-primary outline-none"
          />
          {loading && <Icon name="Loader2" size={16} className="animate-spin text-accent" />}
        </label>

        <button
          type="button"
          onClick={() => {
            setShowAddForm((open) => !open);
            setCreateError('');
          }}
          className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-accent/40 bg-accent/10 px-3 text-xs font-semibold text-accent transition hover:bg-accent/20"
        >
          <Icon name={showAddForm ? 'X' : 'UserPlus'} size={14} />
          <span>{showAddForm ? 'Batal' : '+ Add New Patient'}</span>
        </button>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleCreatePatient}
          className="mt-3 space-y-3 rounded-xl border border-primary/15 bg-surface-elevated p-3.5"
        >
          <p className="text-xs font-semibold uppercase tracking-wide text-secondary">
            Tambah Pasien Baru
          </p>

          <div>
            <input
              type="text"
              required
              value={newPatient.full_name}
              onChange={(e) => setNewPatient((p) => ({ ...p, full_name: e.target.value }))}
              placeholder="Nama lengkap pasien *"
              className="w-full rounded-lg border border-primary/15 bg-surface px-3 py-2 text-sm text-primary outline-none focus:border-accent"
            />
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={newPatient.mrn}
              onChange={(e) => setNewPatient((p) => ({ ...p, mrn: e.target.value }))}
              placeholder="MRN (opsional)"
              className="rounded-lg border border-primary/15 bg-surface px-3 py-2 text-xs text-primary outline-none focus:border-accent"
            />
            <input
              type="date"
              value={newPatient.date_of_birth}
              onChange={(e) => setNewPatient((p) => ({ ...p, date_of_birth: e.target.value }))}
              aria-label="Tanggal lahir"
              className="rounded-lg border border-primary/15 bg-surface px-3 py-2 text-xs text-primary outline-none focus:border-accent"
            />
            <select
              value={newPatient.gender}
              onChange={(e) => setNewPatient((p) => ({ ...p, gender: e.target.value }))}
              aria-label="Jenis kelamin"
              className="rounded-lg border border-primary/15 bg-surface px-3 py-2 text-xs text-primary outline-none focus:border-accent"
            >
              <option value="">Gender (opsional)</option>
              <option value="male">Male</option>
              <option value="female">Female</option>
              <option value="other">Other</option>
            </select>
          </div>

          {createError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
              {createError}
            </div>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setShowAddForm(false);
                setCreateError('');
              }}
              className="rounded-lg border border-primary/15 px-3 py-1.5 text-xs font-medium text-secondary hover:bg-surface"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={creating}
              className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3.5 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
            >
              {creating && <Icon name="Loader2" size={13} className="animate-spin" />}
              <span>{creating ? 'Menyimpan...' : 'Simpan & Pilih'}</span>
            </button>
          </div>
        </form>
      )}

      {error && (
        <div className="mt-3 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
          {error}
        </div>
      )}

      <div className="mt-3 max-h-64 space-y-2 overflow-y-auto">
        {!loading && !error && patients.length === 0 && (
          <div className="rounded-xl border border-dashed border-primary/15 p-6 text-center">
            <p className="text-sm font-semibold text-primary">
              {query.trim() ? 'Pasien tidak ditemukan' : 'Belum ada pasien terdaftar'}
            </p>
            <p className="mt-1 text-xs text-secondary">
              Klik &ldquo;+ Add New Patient&rdquo; di atas untuk menambahkan pasien baru langsung di sini.
            </p>
          </div>
        )}

        {patients.map((patient) => {
          const selected = String(selectedPatient?.id) === String(patient.id);
          return (
            <button
              key={patient.id}
              type="button"
              onClick={() => onSelect?.(patient)}
              className={`w-full rounded-xl border p-3 text-left transition ${
                selected
                  ? 'border-accent bg-accent/10'
                  : 'border-primary/10 bg-surface hover:border-accent/30'
              }`}
            >
              <p className="text-sm font-semibold text-primary">
                {patient.name || 'Pasien tanpa nama'}
              </p>
              <p className="mt-1 text-xs text-secondary">
                #{patient.patientCode || patient.code || patient.id}
                {patient.phone ? ` · ${patient.phone}` : ''}
              </p>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default PatientSearchPicker;
