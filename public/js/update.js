/* KARGADA — keep open pages fresh without losing what was typed.
 *
 * 1. Updates: a page knows the build it was loaded from (<meta name="kg-build">).
 *    It asks the server for the current build when the tab comes back into view,
 *    when the connection returns, and every 5 minutes.
 * 2. Hourly refresh: a page that has been open for an hour reloads itself.
 *
 * Either way the reload waits for a quiet moment — never while someone is typing,
 * choosing from a list, or has a window/pop-up open — and what was entered is
 * carried across: typed fields, the open tab or view, and the scroll position.
 * (The Book page also keeps its full booking draft — see app.js.)
 * After a deploy, admin and driver pages show a "Refresh" banner instead of
 * reloading on their own; they still get the quiet hourly refresh. */
(function () {
  'use strict';
  const meta = document.querySelector('meta[name="kg-build"]');
  const mine = meta && meta.content;
  const path = location.pathname;
  const staffPage = /^\/(admin|driver|d\/|drive)/.test(path);
  const HOUR = 60 * 60 * 1000;
  const loadedAt = Date.now();
  const CARRY = 'kargada.reload';
  let want = '';          // '' | 'update' | 'hourly'
  let shown = false;

  // ------------------------------------------------------------ quiet moment --
  let lastActive = Date.now();
  ['keydown', 'pointerdown', 'input', 'wheel', 'touchstart'].forEach((ev) =>
    document.addEventListener(ev, () => { lastActive = Date.now(); }, { capture: true, passive: true }));
  const IDLE = 5 * 60 * 1000;

  function busy() {
    if (document.querySelector('button[data-busy="1"], button[aria-busy="true"]')) return true;   // a save or booking is being sent
    const idle = document.visibilityState === 'hidden' || Date.now() - lastActive > IDLE;
    const a = document.activeElement;
    const typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && !/^(checkbox|radio|button|submit)$/.test(a.type);
    if (typing && Date.now() - lastActive < IDLE) return true;                                     // typing right now
    // A pop-up or open list holds the reload only while someone is using the page;
    // one left open and forgotten doesn't block it (what was typed is carried over).
    if (!idle && document.querySelector('dialog[open], .modal.open, .sheet.open, .overlay.open, .suggestions.open, #detailSheet.open, .drawer.open')) return true;
    return false;
  }

  // ------------------------------------------------- carry the page across --
  const skip = (el) => !el.id || /^(password|file|hidden)$/.test(el.type) || el.closest('[data-no-carry], #view-book') || /pass|otp|code|token/i.test(el.id);
  function snapshot() {
    const fields = {};
    document.querySelectorAll('input, textarea, select').forEach((el) => {
      if (skip(el)) return;
      if (el.type === 'checkbox' || el.type === 'radio') fields[el.id] = { c: el.checked };
      else if (el.value !== '') fields[el.id] = { v: el.value };
    });
    const view = document.querySelector('.view.active');
    const tab = document.querySelector('.admin-tab.active');
    return { path, at: Date.now(), y: window.scrollY, fields,
      view: view && view.id ? view.id.replace(/^view-/, '') : '', tab: tab ? tab.dataset.tab : '' };
  }
  function reloadKeepingInput() {
    try { sessionStorage.setItem(CARRY, JSON.stringify(snapshot())); } catch (e) { /* storage off: reload anyway */ }
    location.reload();
  }
  function restore() {
    let s = null;
    try { s = JSON.parse(sessionStorage.getItem(CARRY) || 'null'); sessionStorage.removeItem(CARRY); } catch (e) { return; }
    if (!s || s.path !== path || Date.now() - s.at > 120000) return;
    const put = () => {
      Object.entries(s.fields || {}).forEach(([id, f]) => {
        const el = document.getElementById(id);
        if (!el || skip(el)) return;
        if ('c' in f) { if (el.checked !== f.c) { el.checked = f.c; el.dispatchEvent(new Event('change', { bubbles: true })); } }
        else if (el.value === '' || el.value === el.defaultValue) { el.value = f.v; el.dispatchEvent(new Event('input', { bubbles: true })); }
      });
    };
    const reopen = () => {
      if (s.view && s.view !== 'book') { const t = document.querySelector(`.tab[data-view="${s.view}"]`); if (t) t.click(); }
      if (s.tab && s.tab !== 'orders') { const t = document.querySelector(`.admin-tab[data-tab="${s.tab}"]`); if (t) t.click(); }
    };
    // Pages draw parts of themselves after loading data, so fill in a few times.
    setTimeout(() => { reopen(); put(); }, 600);
    setTimeout(() => { put(); if (s.y) window.scrollTo(0, s.y); }, 1800);
    setTimeout(put, 4000);
  }

  // ------------------------------------------------------------- triggers --
  function banner() {
    if (shown || !document.body) return;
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
    btn.onclick = reloadKeepingInput;
    bar.appendChild(btn);
    document.body.appendChild(bar);
  }

  function tryReload() {
    if (!want) return;
    if (want === 'update' && staffPage) return banner();
    if (busy()) { if (want === 'update' && document.visibilityState === 'visible') banner(); return; }
    reloadKeepingInput();
  }

  async function checkVersion() {
    if (!mine || !window.fetch || document.visibilityState === 'hidden') return;
    try {
      const r = await fetch('/api/version?t=' + Date.now(), { cache: 'no-store', credentials: 'same-origin' });
      const j = r.ok ? await r.json() : null;
      if (j && j.build && j.build !== mine) { want = 'update'; tryReload(); }
    } catch (e) { /* offline: try again later */ }
  }

  function tick() {
    if (!want && Date.now() - loadedAt >= HOUR) want = 'hourly';
    tryReload();
  }

  restore();
  document.addEventListener('visibilitychange', () => { checkVersion(); tick(); });
  window.addEventListener('online', checkVersion);
  window.addEventListener('pageshow', (e) => { if (e.persisted) { checkVersion(); tick(); } });   // back/forward cache
  document.addEventListener('focusout', () => setTimeout(tick, 1500));    // finished typing → a quiet moment may have come
  setInterval(checkVersion, 5 * 60 * 1000);
  setInterval(tick, 30 * 1000);
  setTimeout(checkVersion, 3000);
  window.KARGADA_RELOAD = { now: reloadKeepingInput, loadedAt };
})();
