/* KARGADA — keep open pages on the latest version.
 * A page knows the build it was loaded from (<meta name="kg-build">). It asks the
 * server for the current build when the tab comes back into view, when the
 * connection returns, and every 5 minutes. If KARGADA was updated:
 *  - customer pages (booking, tracking, finding) reload by themselves — the
 *    booking draft is kept, so nothing typed is lost — unless the customer is
 *    typing right now, in which case a banner offers "Refresh";
 *  - admin, driver and application pages only show the banner, so no one's
 *    work is interrupted. */
(function () {
  'use strict';
  const meta = document.querySelector('meta[name="kg-build"]');
  const mine = meta && meta.content;
  if (!mine || !window.fetch) return;
  const path = location.pathname;
  const quiet = /^\/(admin|driver|drive)/.test(path);      // never auto-reload these
  let shown = false;
  let checking = false;

  function typing() {
    const a = document.activeElement;
    return a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.type !== 'checkbox' && a.type !== 'radio';
  }

  function banner() {
    if (shown) return;
    shown = true;
    const bar = document.createElement('div');
    bar.setAttribute('role', 'status');
    bar.style.cssText = 'position:fixed;left:50%;bottom:18px;transform:translateX(-50%);z-index:99999;display:flex;gap:12px;align-items:center;' +
      'background:#142046;color:#fff;padding:10px 12px 10px 16px;border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.25);font:600 14px/1.3 Inter,system-ui,sans-serif;max-width:calc(100% - 24px)';
    bar.innerHTML = '<span>KARGADA has been updated.</span>';
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Refresh';
    btn.style.cssText = 'border:0;border-radius:8px;padding:8px 14px;background:#2f6bff;color:#fff;font:inherit;cursor:pointer';
    btn.onclick = () => location.reload();
    bar.appendChild(btn);
    document.body.appendChild(bar);
  }

  async function check() {
    if (checking || document.visibilityState === 'hidden') return;
    checking = true;
    try {
      const r = await fetch('/api/version?t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' });
      const j = r.ok ? await r.json() : null;
      if (j && j.build && j.build !== mine) {
        if (!quiet && !typing() && !document.querySelector('.modal.open, dialog[open]')) location.reload();
        else banner();
      }
    } catch (e) { /* offline: try again later */ }
    checking = false;
  }

  document.addEventListener('visibilitychange', check);
  window.addEventListener('online', check);
  window.addEventListener('pageshow', (e) => { if (e.persisted) check(); });   // restored from the back/forward cache
  setInterval(check, 5 * 60 * 1000);
  setTimeout(check, 3000);
})();
