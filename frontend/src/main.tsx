import '@fontsource-variable/inter';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import { db, setActiveDatabase, userDbName } from './db/db';
import { ensureSeedData } from './db/seed';
import { readSession } from './auth/session';
import { autoPostDueRecurring, purgeExpiredTrash } from './lib/actions';
import './styles.css';

registerSW({ immediate: true });

async function start() {
  const rootElement = document.getElementById('root');
  if (!rootElement) throw new Error('Root element is missing.');
  try {
    const session = readSession();
    setActiveDatabase(session ? userDbName(session.userId) : undefined);
    await ensureSeedData();
    const settings = await db.settings.get('app');
    await purgeExpiredTrash(settings?.trashRetentionDays ?? 30).catch(() => 0);
    await autoPostDueRecurring().catch(() => 0);
    if (navigator.storage?.persist) {
      navigator.storage.persist().catch(() => undefined);
    }
    createRoot(rootElement).render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
  } catch (error) {
    rootElement.innerHTML = `
      <div style="max-width:560px;margin:12vh auto;padding:24px;font-family:system-ui;line-height:1.6">
        <h1>DeAl could not start</h1>
        <p>Local storage (IndexedDB) is unavailable. Allow local storage, leave private browsing mode or use a current browser.</p>
        <pre style="white-space:pre-wrap;background:#fee;padding:12px;border-radius:8px">${String(error)}</pre>
      </div>`;
  }
}

void start();
