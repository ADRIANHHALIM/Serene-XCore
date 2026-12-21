import test from 'node:test';
import assert from 'node:assert/strict';
import { CLINIC_ROLES, collectUserRoles, isDentistUser, isStudentUser } from './clinicRoles.js';

test('student and dentist role helpers identify roles accurately', () => {
  const student = { id: 10, roles: ['student'] };
  const dentist = { id: 20, roles: ['dentist'] };

  assert.equal(CLINIC_ROLES.STUDENT, 'student');
  assert.equal(CLINIC_ROLES.DENTIST, 'dentist');
  assert.deepEqual(collectUserRoles(student), ['student']);
  assert.equal(isStudentUser(student), true);
  assert.equal(isDentistUser(student), false);
  assert.equal(isDentistUser(dentist), true);
  assert.equal(isStudentUser(dentist), false);
});
