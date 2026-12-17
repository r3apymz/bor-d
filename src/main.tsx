import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/inter';
import './styles.css';
import App from './App';
import { ensureDefaults } from './db/defaults';
import { initSync } from './sync/sync';
import { db, isDemo } from './db/db';
import { initNative } from './lib/platform';
import { installAutoFit } from './lib/autofit';

async function boot() {
  try {
    await db.open();
    await ensureDefaults();
    if (isDemo() && sessionStorage.getItem('bord.seedDemo')) {
      sessionStorage.removeItem('bord.seedDemo');
      await (await import('./pages/profileData')).seedDemo();
    }
    // Ask the browser not to evict our data under storage pressure (best effort).
    if (navigator.storage?.persist) void navigator.storage.persist();
  } catch (e) {
    document.getElementById('root')!.innerHTML =
      `<div style="padding:32px;font-family:system-ui;color:#F5F5F5;background:#090909;min-height:100vh"><h2>Bor/d couldn't open its local database</h2><p style="color:#A3A3A3">${String((e as Error)?.message ?? e).replace(/</g, '&lt;')}</p><p style="color:#A3A3A3">Private browsing modes sometimes block storage. Try a normal window.</p></div>`;
    return;
  }
  initSync();
  ReactDOM.createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
  void initNative();
  installAutoFit();
}
void boot();
