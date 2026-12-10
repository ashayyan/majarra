import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './fonts';
import './styles/tokens.css';
import './styles/app.css';
import './styles/messages.css';
import './styles/approval.css';
import './styles/engines.css';
import './styles/chat.css';
import { App } from './App';
import { I18nProvider } from './i18n';
import { getBridge, type MajarraBridge } from './bridge';

// Inside Electron the preload provides window.majarra. On the plain Vite dev server only,
// fall back to the typed mock so the thread list has something to show. The import is
// dynamic and behind import.meta.env.DEV, so production builds never contain the mock.
async function resolveBridge(): Promise<MajarraBridge | null> {
  const real = getBridge();
  if (real) return real;
  if (import.meta.env.DEV) {
    const mock = await import('./mockBridge');
    return mock.createMockBridge({ threads: mock.SAMPLE_THREADS });
  }
  return null;
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
const mount = root;

void resolveBridge().then((bridge) => {
  createRoot(mount).render(
    <StrictMode>
      <I18nProvider locale="ar">
        <App bridge={bridge} />
      </I18nProvider>
    </StrictMode>,
  );
});
