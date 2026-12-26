// Optional Yandex Metrica on the public landing page only.
(() => {
  'use strict';
  if (location.hostname !== 'detektum.ru' || location.pathname !== '/') return;
  const panel = document.getElementById('landing-metrics-notice');
  const controls = document.querySelectorAll('[data-landing-metrics-settings]');
  const id = 115056926;
  // The map viewer embeds the landing with this exact debug query. A preview
  // has its own consent and never contributes hits, click events or recordings.
  const preview = location.search === '?_ym_debug=1';
  const choiceKey = preview ? 'detektum.yandexMetrica.preview.v1' : 'detektum.yandexMetrica.v1';
  const lifetime = 180 * 86400000;
  const blocked = () => navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true ||
    localStorage.getItem('detektum.disableMetrics') === '1';
  const safeURL = location.origin + '/';
  const seen = new URLSearchParams(location.search);
  const campaign = new URLSearchParams();
  for (const [k,v] of seen) {
    if (preview && k === '_ym_debug' && v === '1') continue;
    if (/^utm_(source|medium|campaign|content|term)$/.test(k) &&
        /^[\p{L}\d _.-]{1,64}$/u.test(v) && !/\d{10}/.test(v.replace(/[\s._-]/g, ''))) {
      campaign.set(k,v);
    } else if (/^(yclid|vkclid|mt_click_id)$/.test(k) && /^[A-Za-z0-9_-]{1,128}$/.test(v)) {
      campaign.set(k,v);
    } else {
      // Do not initialise a session recorder on a landing URL carrying unknown or private values.
      return;
    }
  }
  if (!panel) return;
  let active = false;
  function start() {
    if (active || blocked()) return;
    active = true;
    const tag = document.createElement('script');
    window.ym = window.ym || function () { (window.ym.a = window.ym.a || []).push(arguments); };
    window.ym.l = Date.now();
    let source = '';
    try { source = new URL(document.referrer).origin; } catch {}
    window.ym(id, 'init', { defer:true, webvisor:!preview, clickmap:!preview, trackLinks:false, accurateTrackBounce:!preview, disableYtm:true });
    if (!preview) window.ym(id, 'hit', safeURL + (campaign.size ? '?' + campaign.toString() : ''), { referer:source });
    tag.async = true;
    tag.referrerPolicy = 'no-referrer';
    tag.src = 'https://mc.yandex.ru/metrika/tag.js?id=' + id;
    document.head.appendChild(tag);
  }
  function stop() {
    if (!active) return;
    active = false;
    try { window.ym(id, 'destruct'); } catch {}
    // Drop the already loaded script and replay session before returning.
    location.reload();
  }
  function select(accepted) {
    try {
      localStorage.setItem(choiceKey, JSON.stringify({ accepted, expires: Date.now() + lifetime }));
    } catch { if (accepted) return; }
    panel.hidden = true;
    if (accepted) start(); else stop();
  }
  let saved;
  try {
    if (blocked()) return;
    saved = JSON.parse(localStorage.getItem(choiceKey) || 'null');
  } catch { return; }
  for (const control of controls) {
    control.hidden = false;
    control.addEventListener('click', () => { panel.hidden = !panel.hidden; });
  }
  panel.querySelector('[data-metrics-yes]').addEventListener('click', () => select(true));
  panel.querySelector('[data-metrics-no]').addEventListener('click', () => select(false));
  document.addEventListener('click', event => {
    if (preview || !active || !(event.target instanceof Element)) return;
    const target = event.target.closest('a[data-demo],a[data-catalog],[data-case]');
    if (!target) return;
    const goal = target.hasAttribute('data-demo') ? 'landing_demo_click' :
      target.hasAttribute('data-catalog') ? 'landing_catalog_click' : 'landing_case_open';
    window.ym(id, 'reachGoal', goal);
  }, {capture:true});
  if (saved && typeof saved.accepted === 'boolean' && saved.expires > Date.now()) {
    if (saved.accepted) start();
  } else panel.hidden = false;
})();
