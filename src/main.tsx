import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { ThemeProvider } from './contexts/ThemeContext';
import { ensurePopoverPolyfill } from './utils/topLayer';

import i18n from './locales/i18n';
import Routes from './appRoutes';
import ErrorBoundary from './components/ErrorBoundary';
import './style/global.css';

ensurePopoverPolyfill();

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <ErrorBoundary>
      <I18nextProvider i18n={i18n}>
        <ThemeProvider>
          <Routes />
        </ThemeProvider>
      </I18nextProvider>
    </ErrorBoundary>
  );
}
