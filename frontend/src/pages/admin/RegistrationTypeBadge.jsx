import React from 'react';
import AppIcon from '../../components/AppIcon';

export default function RegistrationTypeBadge({ accountType }) {
  if (accountType === 'student') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-purple-100 px-2.5 py-1 text-xs font-medium text-purple-700 dark:bg-purple-900/30 dark:text-purple-300">
        <AppIcon name="GraduationCap" size={12} />
        Mahasiswa
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2.5 py-1 text-xs font-medium text-blue-700 dark:bg-blue-900/30 dark:text-blue-300">
      <AppIcon name="User" size={12} />
      Dokter Gigi
    </span>
  );
}
