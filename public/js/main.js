// Entry point: load configuration and session, then start the router.
import { S, api, refreshMe, connectStream, applyLang, render, afterRender, toast, t } from './core.js';
import { mountSite } from './site.js';
import './account.js';
import './portal.js';
import './trader.js';
import './partner.js';
import './bo.js';

afterRender.unshift((path, root) => mountSite(path, root));

async function boot() {
  applyLang();
  try { S.cfg = await api('/api/public/config'); } catch { document.getElementById('app').textContent = 'Service unavailable. Please try again shortly.'; return; }
  await refreshMe().catch(() => null);
  if (S.me && S.me.user.lang && !localStorage.getItem('zs_lang')) { S.lang = S.me.user.lang; applyLang(); }
  connectStream();
  window.addEventListener('hashchange', render);
  await render();
  // Session checks: the server ends idle sessions after 30 minutes; reflect that in the browser.
  setInterval(async () => {
    if (!S.me) return;
    const had = S.me; await refreshMe().catch(() => null);
    if (had && !S.me) { toast(t('You were logged out after 30 minutes without activity.'), 'warn', 10000); connectStream(); location.hash = '#/login'; }
  }, 60000);
}
boot();
