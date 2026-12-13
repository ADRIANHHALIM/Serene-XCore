import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyAuthFailure,
  parseEmbedUrlParams,
  resolveEmbedPermissions,
} from './embedSession.mjs';

test('parseEmbedUrlParams detects embed flags, strips embed_token from URL, and normalizes study_id/case_id', () => {
  const parsed = parseEmbedUrlParams('?embed=true&embed_token=eyJ.secret.sig&study_id=42&case_id=c-9&patient_ref=EMR-7');
  assert.equal(parsed.isEmbed, true);
  assert.equal(parsed.embedToken, 'eyJ.secret.sig');
  assert.equal(parsed.studyId, '42');
  assert.equal(parsed.caseId, 'c-9');
  assert.equal(parsed.patientRef, 'EMR-7');
  assert.equal(parsed.urlDirty, true);
  assert.ok(!parsed.cleanSearch.includes('embed_token'), 'embed_token must be stripped from browser URL');
  assert.ok(parsed.cleanSearch.includes('studyId=42'));
  assert.ok(parsed.cleanSearch.includes('caseId=c-9'));

  const standalone = parseEmbedUrlParams('?studyId=12', false);
  assert.equal(standalone.isEmbed, false);
  assert.equal(standalone.embedToken, '');
  assert.equal(standalone.urlDirty, false);
});

test('resolveEmbedPermissions enforces readonly fail-closed and disables all mutations in readonly embed scope', () => {
  const readonlyEmbed = resolveEmbedPermissions(true, { study_id: 99, case_id: 'case-1', readonly: true });
  assert.equal(readonlyEmbed.isReadOnly, true);
  assert.equal(readonlyEmbed.canUpload, false);
  assert.equal(readonlyEmbed.canDelete, false);
  assert.equal(readonlyEmbed.canAnnotate, false);
  assert.equal(readonlyEmbed.canManageCases, false);
  assert.equal(readonlyEmbed.canEditPatients, false);
  assert.equal(readonlyEmbed.scopedStudyId, '99');
  assert.equal(readonlyEmbed.scopedCaseId, 'case-1');

  // Missing embedScope in embed mode fails closed to read-only
  const missingScope = resolveEmbedPermissions(true, null);
  assert.equal(missingScope.isReadOnly, true);
  assert.equal(missingScope.canAnnotate, false);

  // Explicit write-enabled embed scope
  const writableEmbed = resolveEmbedPermissions(true, { study_id: 99, readonly: false });
  assert.equal(writableEmbed.isReadOnly, false);
  assert.equal(writableEmbed.canAnnotate, true);

  // Standalone dentist session
  const standalone = resolveEmbedPermissions(false, null);
  assert.equal(standalone.isReadOnly, false);
  assert.equal(standalone.canUpload, true);
});

test('classifyAuthFailure never redirects to /login or clears standalone tokens during embed mode', () => {
  const embed401 = classifyAuthFailure({ isEmbedMode: true, status: 401 });
  assert.equal(embed401.shouldRedirectToLogin, false);
  assert.equal(embed401.showEmbedExpiredState, true);
  assert.equal(embed401.clearStandaloneStorage, false);
  assert.ok(embed401.message.toLowerCase().includes('expired'));

  const standalone401 = classifyAuthFailure({ isEmbedMode: false, status: 401 });
  assert.equal(standalone401.shouldRedirectToLogin, true);
  assert.equal(standalone401.showEmbedExpiredState, false);
  assert.equal(standalone401.clearStandaloneStorage, true);
});
