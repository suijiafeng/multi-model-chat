import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import enTranslations from './en/translation.json';
import zhTranslations from './zh/translation.json';

const getInitialLanguage = (): string => {
  try {
    return (typeof window !== 'undefined' && window.localStorage.getItem('appLanguage')) || 'zh';
  } catch {
    return 'zh';
  }
};

const syncHtmlLang = (lng: string): void => {
  if (typeof document !== 'undefined') {
    document.documentElement.lang = lng?.startsWith('zh') ? 'zh-CN' : 'en';
  }
};

const initialLanguage = getInitialLanguage();

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: enTranslations },
    zh: { translation: zhTranslations },
  },
  lng: initialLanguage,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

syncHtmlLang(initialLanguage);
i18n.on('languageChanged', syncHtmlLang);

export default i18n;
