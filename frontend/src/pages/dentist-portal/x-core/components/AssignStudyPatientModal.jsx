import React, { useEffect, useRef, useState } from 'react';
import AppIcon from '../../../../components/AppIcon';
import ModalPortal from '../../../../components/ui/ModalPortal';
import { aiHttp } from '../../../../utils/httpClient';
import { useAuth } from '../../../../contexts/AuthContext';
import { isStudentUser } from '../../../../utils/clinicRoles';
import {
    assignStudentSupervisor,
    listStudentSupervisors,
    listSupervisorDentists,
} from '../utils/studentApprovalsApi';
import PatientSearchPicker from '../../components/PatientSearchPicker';

const AssignStudyPatientModal = ({
    study,
    onClose,
    onAssigned,
}) => {
    const { user } = useAuth();
    const isStudent = isStudentUser(user);
    const [selectedPatient, setSelectedPatient] = useState(null);
    const [supervisors, setSupervisors] = useState([]);
    const [selectedSupervisorId, setSelectedSupervisorId] = useState('');
    const [analysisCases, setAnalysisCases] = useState([]);
    const [selectedAnalysisCaseId, setSelectedAnalysisCaseId] = useState('');
    const [existingAssignment, setExistingAssignment] = useState(null);
    const [saving, setSaving] = useState(false);
    const savingRef = useRef(false);
    const [error, setError] = useState('');

    useEffect(() => {
        setSelectedPatient(null);
        setSelectedSupervisorId('');
        setSelectedAnalysisCaseId('');
        setExistingAssignment(null);
        setSaving(false);
        setError('');
    }, [study?.id]);

    useEffect(() => {
        if (!isStudent || !study?.id) return undefined;
        let active = true;
        Promise.all([
            listSupervisorDentists(),
            listStudentSupervisors(),
            aiHttp.get('/x-core/analysis-cases').then((r) => r.data?.cases || []).catch(() => []),
        ])
            .then(([dentists, assignments, cases]) => {
                if (!active) return;
                setSupervisors(dentists || []);
                setAnalysisCases(cases || []);
                const match = (assignments || []).find((a) => a.studyId === study.id);
                if (match) {
                    setExistingAssignment(match);
                    setSelectedSupervisorId(String(match.supervisorDentistId));
                    if (match.analysisCaseId) {
                        setSelectedAnalysisCaseId(String(match.analysisCaseId));
                    }
                }
            })
            .catch(() => {});
        return () => { active = false; };
    }, [isStudent, study?.id]);

    if (!study) return null;
    const hasCurrentPatient = study.patientId !== null && study.patientId !== undefined;

    const handleAssign = async () => {
        const canSubmitDpjpOnly = isStudent && hasCurrentPatient && Boolean(selectedSupervisorId);
        if ((!selectedPatient?.id && !canSubmitDpjpOnly) || saving || savingRef.current) return;
        savingRef.current = true;
        setSaving(true);
        setError('');
        try {
            let updatedStudy = study;
            const resolvedPatientId = selectedPatient?.id ?? study.patientId;
            if (selectedPatient?.id) {
                const { data } = await aiHttp.patch(
                    `/x-core/studies/${study.id}/patient`,
                    { patientId: selectedPatient.id },
                );
                updatedStudy = data.study;
            }
            if (isStudent && selectedSupervisorId) {
                await assignStudentSupervisor({
                    supervisorDentistId: Number(selectedSupervisorId),
                    patientId: resolvedPatientId,
                    studyId: study.id,
                    ...(selectedAnalysisCaseId ? { analysisCaseId: selectedAnalysisCaseId } : {}),
                });
            }
            onAssigned?.(updatedStudy);
        } catch (requestError) {
            setError(
                requestError.response?.data?.error?.message
                || requestError.response?.data?.message
                || requestError.response?.data?.error
                || 'Patient assignment failed.',
            );
        } finally {
            savingRef.current = false;
            setSaving(false);
        }
    };

    return (
        <ModalPortal>
            <div
                className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
                role="dialog"
                aria-modal="true"
                aria-labelledby="assign-xcore-patient-title"
                onClick={onClose}
            >
                <div
                    className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-primary/10 bg-surface p-6 shadow-2xl"
                    onClick={(event) => event.stopPropagation()}
                >
                    <div className="flex items-start justify-between gap-4">
                        <div>
                            <h3 id="assign-xcore-patient-title" className="text-xl font-bold text-primary">
                                {hasCurrentPatient ? 'Change Patient' : 'Assign Patient'}
                            </h3>
                            <p className="mt-1 text-sm text-secondary">
                                {hasCurrentPatient
                                    ? `Current: ${study.patient?.name || study.patientName || 'Patient'} · ${study.patientIdDisplay || study.realPatientId}`
                                    : 'This study is currently stored only in Gallery. Select a patient when the clinical linkage is known.'}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={saving}
                            aria-label="Close patient assignment"
                            className="rounded-xl p-2 text-muted hover:bg-primary/5 disabled:opacity-50"
                        >
                            <AppIcon name="X" size={18} />
                        </button>
                    </div>

                    <div className="mt-5">
                        <PatientSearchPicker
                            selectedPatient={selectedPatient}
                            onSelect={setSelectedPatient}
                        />
                    </div>

                    {isStudent && (
                        <div className="mt-4 rounded-2xl border border-primary/15 bg-canvas/60 p-4">
                            <div className="flex items-center justify-between gap-2">
                                <label className="text-xs font-semibold uppercase tracking-wide text-secondary">
                                    Supervisor / DPJP (Dentist)
                                </label>
                                {existingAssignment?.status && (
                                    <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase text-amber-300">
                                        {existingAssignment.status}
                                    </span>
                                )}
                            </div>
                            <select
                                value={selectedSupervisorId}
                                onChange={(e) => setSelectedSupervisorId(e.target.value)}
                                className="mt-2 w-full rounded-xl border border-primary/15 bg-surface px-3 py-2 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-sky-500"
                            >
                                <option value="">Select DPJP Supervisor (optional)</option>
                                {supervisors.map((doc) => (
                                    <option key={doc.id} value={String(doc.id)}>
                                        {doc.fullName}{doc.specialization ? ` — ${doc.specialization}` : ''}
                                    </option>
                                ))}
                            </select>
                            {analysisCases.length > 0 && (
                                <div className="mt-3">
                                    <label className="text-xs font-semibold uppercase tracking-wide text-secondary">
                                        Analysis Case (Optional)
                                    </label>
                                    <select
                                        value={selectedAnalysisCaseId}
                                        onChange={(e) => setSelectedAnalysisCaseId(e.target.value)}
                                        className="mt-1.5 w-full rounded-xl border border-primary/15 bg-surface px-3 py-2 text-sm text-primary focus:outline-none focus:ring-1 focus:ring-sky-500"
                                    >
                                        <option value="">Link specific analysis case (optional)</option>
                                        {analysisCases
                                            .filter((c) => !selectedPatient?.id || Number(c.patient_id) === Number(selectedPatient.id))
                                            .map((c) => (
                                                <option key={c.id} value={String(c.id)}>
                                                    {c.title} ({c.status})
                                                </option>
                                            ))}
                                    </select>
                                </div>
                            )}
                        </div>
                    )}

                    {error && (
                        <div className="mt-4 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                            {typeof error === 'string' ? error : (error?.message || error?.error || 'An error occurred')}
                        </div>
                    )}

                    <div className="mt-6 flex justify-end gap-3">
                        <button
                            type="button"
                            onClick={onClose}
                            disabled={saving}
                            className="rounded-xl border border-primary/15 px-4 py-2.5 text-sm font-semibold text-secondary disabled:opacity-50"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={handleAssign}
                            disabled={saving || (!selectedPatient?.id && !(isStudent && hasCurrentPatient && selectedSupervisorId))}
                            className="inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {saving && <AppIcon name="Loader2" size={15} className="animate-spin" />}
                            {saving
                                ? 'Saving…'
                                : (!selectedPatient?.id && isStudent && hasCurrentPatient && selectedSupervisorId)
                                    ? 'Submit to DPJP'
                                    : hasCurrentPatient ? 'Change Patient' : 'Assign Patient'}
                        </button>
                    </div>
                </div>
            </div>
        </ModalPortal>
    );
};

export default AssignStudyPatientModal;
