import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../../../contexts/AuthContext';
import { isDentistUser } from '../../../../utils/clinicRoles';
import { decideStudentApproval, listDpjpApprovals } from '../utils/studentApprovalsApi';
import { submissionOf } from './state/approval.mjs';

const messageOf = (error) => error?.response?.data?.message || error?.response?.data?.error?.message || error?.message || '';

/**
 * The submission this study belongs to. A student's comes from the viewer around the
 * workspace, which also owns the form. A supervisor's is looked up here, and only for a
 * study that is open to look at: nobody decides about their own work.
 */
export default function useApproval({ study, submission = null, onSubmit = null }) {
  const { user } = useAuth();
  const supervising = Boolean(study.readOnly) && isDentistUser(user);
  const [found, setFound] = useState(null);

  useEffect(() => {
    setFound(null);
    if (!supervising) return undefined;
    let cancelled = false;
    listDpjpApprovals('all')
      .then(({ approvals }) => { if (!cancelled) setFound(submissionOf(approvals, study.id)); })
      .catch((error) => console.warn('[Workspace] Pengajuan tidak terbaca:', error));
    return () => { cancelled = true; };
  }, [study.id, supervising]);

  const decide = useCallback(async (decision, note) => {
    try {
      setFound(await decideStudentApproval(found.id, decision, note.trim()));
      return '';
    } catch (error) {
      return messageOf(error);
    }
  }, [found]);

  return useMemo(() => {
    if (onSubmit) return { role: 'student', submission, submit: onSubmit };
    return found ? { role: 'supervisor', submission: found, decide } : null;
  }, [decide, found, onSubmit, submission]);
}
