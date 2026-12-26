// Optional, first-party attribution. Neither storage nor metrics are prerequisites for playing.
(() => {
  'use strict';
  // Map preview must not inflate the actual funnel.
  if (location.pathname === '/' && location.search === '?_ym_debug=1') return;
  const key = 'detektum.firstVisit.v1';
  const preference = 'detektum.disableMetrics';
  const lifetime = 30 * 86400000;
  const utmKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
  // Exact Search hosts, not `includes("google")` nor arbitrary subdomains.
  // Regional Google suffixes: https://www.google.com/supported_domains
  const googleDomains = new Set((
    'com ad ae com.af com.ag al am co.ao com.ar as at com.au az ba com.bd be bf bg com.bh bi bj com.bn com.bo ' +
    'com.br bs bt co.bw by com.bz ca cd cf cg ch ci co.ck cl cm cn com.co co.cr com.cu cv com.cy cz de dj dk dm ' +
    'com.do dz com.ec ee com.eg es com.et fi com.fj fm fr ga ge gg com.gh com.gi gl gm gr com.gt gy com.hk hn hr ' +
    'ht hu co.id ie co.il im co.in iq is it je com.jm jo co.jp co.ke com.kh ki kg co.kr com.kw kz la com.lb li lk ' +
    'co.ls lt lu lv com.ly co.ma md me mg mk ml com.mm mn com.mt mu mv mw com.mx com.my co.mz com.na com.ng ' +
    'com.ni ne nl no com.np nr nu co.nz com.om com.pa com.pe com.pg com.ph com.pk pl pn com.pr ps pt com.py ' +
    'com.qa ro ru rw com.sa com.sb sc se com.sg sh si sk com.sl sn so sm sr st com.sv td tg co.th com.tj tl tm ' +
    'tn to com.tr tt com.tw co.tz com.ua co.ug co.uk com.uy co.uz com.vc co.ve co.vi com.vn vu ws rs co.za co.zm co.zw cat'
  ).split(' ').map(suffix => 'google.' + suffix));
  const yandexDomains = new Set(['ya.ru', 'yandex.ru', 'yandex.com', 'yandex.by', 'yandex.kz', 'yandex.ua', 'yandex.com.tr']);
  const paidClickParams = ['gclid', 'dclid', 'gbraid', 'wbraid', 'yclid'];
  const query = new URLSearchParams(location.search);
  const isLanding = location.pathname === '/';
  const browserOptOut = navigator.doNotTrack === '1' || navigator.globalPrivacyControl === true;
  function disabled() {
    try {
      return browserOptOut || localStorage.getItem(preference) === '1';
    } catch {
      return true;
    }
  }

  function campaignFrom(source) {
    const tags = {};
    for (const name of utmKeys) {
      const value = source.get(name);
      // Campaign labels only. Do not copy URLs, contacts or arbitrary query strings.
      if (value?.trim() && /^[\p{L}\d _.-]{1,64}$/u.test(value) &&
          !/\d{10}/.test(value.replace(/[\s._-]/g, ''))) tags[name] = value.trim();
    }
    return tags;
  }

  function searchEngineFrom(referrer) {
    // Paid identifiers take precedence even when a campaign has no UTM tags.
    if (utmKeys.some(name => query.has(name)) || paidClickParams.some(name => query.has(name))) return;
    try {
      const url = new URL(referrer);
      if (!['https:', 'http:'].includes(url.protocol) || url.port || url.username || url.password) return;
      if (paidClickParams.some(name => url.searchParams.has(name))) return;
      const host = url.hostname.replace(/\.$/, '').replace(/^www\./, '');
      // Cross-origin referrers are usually origin-only. When a path survives,
      // don't call a known non-search page or advertising redirect organic.
      const path = url.pathname;
      if (googleDomains.has(host) && (path === '/' || /^\/(?:search|url|imgres|webhp)(?:\/|$)/.test(path))) return 'google';
      if (yandexDomains.has(host) && (path === '/' || /^\/(?:search|yandsearch|images\/search)(?:\/|$)/.test(path))) return 'yandex';
    } catch { /* Missing or invalid referrer: no source to infer. */ }
  }

  function firstVisit() {
    try {
      if (disabled()) {
        localStorage.removeItem(key);
        return;
      }
      let saved;
      try {
        saved = JSON.parse(localStorage.getItem(key) || 'null');
      } catch {
        localStorage.removeItem(key);
      }
      if (/^[0-9a-f]{32}$/.test(saved?.id) && ['mobile','tablet','desktop'].includes(saved.device) &&
          Date.now() < saved.expires && saved.expires <= Date.now() + lifetime) {
        const attribution = { id: saved.id, device: saved.device, campaign: campaignFrom(new URLSearchParams(saved.campaign)) };
        if (saved.searchEngine === 'google' || saved.searchEngine === 'yandex') attribution.searchEngine = saved.searchEngine;
        return attribution;
      }
      if (saved) localStorage.removeItem(key);
      if (!isLanding) return;
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const id = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      const device = innerWidth <= 700 ? 'mobile' : innerWidth <= 1100 ? 'tablet' : 'desktop';
      const visit = { id, device, campaign: campaignFrom(query) };
      const searchEngine = searchEngineFrom(document.referrer);
      if (searchEngine) visit.searchEngine = searchEngine;
      localStorage.setItem(key, JSON.stringify({ ...visit, expires: Date.now() + lifetime }));
      return visit;
    } catch {
      // Private browsing and disabled storage must not break navigation.
      return;
    }
  }

  let visit = firstVisit();
  const labels = visit?.campaign ?? campaignFrom(query);
  function withCampaign(path) {
    const url = new URL(path, location.origin);
    for (const name of utmKeys) url.searchParams.delete(name);
    if (!disabled()) {
      for (const [name, value] of Object.entries(labels)) url.searchParams.set(name, value);
    }
    return url.pathname + url.search + url.hash;
  }

  const sent = new Set();
  function track(event, data = {}) {
    if (disabled()) return;
    try {
      const detail = { event, ...data };
      window.dispatchEvent(new CustomEvent('detektum:landing', { detail }));
      if (Array.isArray(window.dataLayer)) window.dataLayer.push(detail);
      const stage = data.product || event;
      // Paid-case details and payment clicks are counted individually; the server
      // deduplicates browsers per Moscow day. The existing demo funnel stays unique.
      const paidClick = event === 'landing_payment_click' ||
        (event === 'landing_case_open' && ['borrowed-time', 'silence'].includes(data.product));
      if (!visit || (!paidClick && sent.has(stage))) return;
      if (!paidClick) sent.add(stage);
      // Only the first occurrence of each stage is counted. Never transmit the page URL or form fields.
      fetch('/api/player/demo-events', {
        method: 'POST',
        keepalive: true,
        referrerPolicy: 'no-referrer',
        credentials: event === 'demo_return' ? 'same-origin' : 'omit',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ visit, event, placement: data.placement, product: data.product }),
      }).catch(() => {});
    } catch { /* Analytics cannot block a click or an authentication redirect. */ }
  }

  window.demoAttribution = {
    track, withCampaign,
    get visit() { return disabled() ? undefined : visit; },
    get disabled() { return disabled(); },
  };
  function updateLinks() {
    document.querySelectorAll('a[data-demo], #account-nav a, .auth-links a').forEach(link => {
      link.href = withCampaign(link.href);
    });
  }
  window.addEventListener('storage', event => {
    if (event.key === preference || event.key === null) {
      if (disabled() || !event.key) visit = undefined;
      updateLinks();
    }
  });
  const setting = document.getElementById('demo-metrics-enabled');
  if (setting && location.pathname === '/player-privacy.html') {
    const status = document.getElementById('demo-metrics-status');
    function showPreference() {
      setting.checked = !disabled();
      status.textContent = browserOptOut ? 'Статистика отключена в настройках браузера.'
        : setting.checked ? 'Статистика включена.' : 'Статистика отключена для этого браузера.';
    }
    setting.closest('label').hidden = false;
    setting.disabled = browserOptOut;
    showPreference();
    setting.addEventListener('change', () => {
      try {
        if (setting.checked) localStorage.removeItem(preference);
        else {
          localStorage.setItem(preference, '1');
          localStorage.removeItem(key);
          visit = undefined;
        }
        showPreference();
      } catch {
        setting.checked = false;
        status.textContent = 'Хранилище браузера недоступно. Статистика отключена.';
      }
    });
  }
  if (isLanding) {
    updateLinks();
    document.querySelectorAll('a[data-demo]').forEach(link => {
      link.addEventListener('click', () => track('landing_demo_click', { placement: link.dataset.demo }));
    });
    document.querySelectorAll('a[data-pay]').forEach(link => {
      if (link.dataset.pay) link.addEventListener('click', () => track('landing_payment_click', { product: link.dataset.pay }));
    });
    track('landing_view');
  }
})();
