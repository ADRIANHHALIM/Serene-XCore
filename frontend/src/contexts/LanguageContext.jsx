import React, { createContext, useContext } from 'react';

const DEFAULT_LABELS = {
  'common.toast.success': 'Berhasil',
  'common.toast.error': 'Terjadi Kesalahan',
  'common.toast.warning': 'Perhatian',
  'common.toast.info': 'Informasi',
};

const LanguageContext = createContext({
  language: 'id',
  t: (key, fallback) => DEFAULT_LABELS[key] || fallback || key,
});

export const LanguageProvider = ({ children }) => {
  const value = {
    language: 'id',
    t: (key, fallback) => DEFAULT_LABELS[key] || fallback || key,
  };
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export const useLanguage = () => useContext(LanguageContext);
