// Optional, first-party attribution. Neither storage nor metrics are prerequisites for playing.
(() => {
  'use strict';
  const key = 'detektum.firstVisit.v1';
  const preference = 'detektum.disableMetrics';
  const lifetime = 30 * 86400000;
  const utmKeys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'];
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
        return { id: saved.id, device: saved.device, campaign: campaignFrom(new URLSearchParams(saved.campaign)) };
      }
      if (saved) localStorage.removeItem(key);
      if (!isLanding) return;
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      const id = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      const device = innerWidth <= 700 ? 'mobile' : innerWidth <= 1100 ? 'tablet' : 'desktop';
      const visit = { id, device, campaign: campaignFrom(query) };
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
