import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import enTranslations from './en/translation.json';
import zhTranslations from './zh/translation.json';
import { readStorage } from '../utils/storage';

const getInitialLanguage = (): string =>
  (typeof window !== 'undefined' && readStorage('appLanguage')) || 'zh';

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
