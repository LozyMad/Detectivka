// Intentionally runs on a clean checkout before deployment, without installing npm dependencies.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const frontend = path.resolve(__dirname, '../frontend');
const origin = 'https://detektum.ru';
const read = file => fs.readFileSync(path.join(frontend, file), 'utf8');
const home = read('index.html');
const guide = read('how-to-play.html');

function references(file) {
  const source = read(file);
  const links = [];
  if (file.endsWith('.html')) {
    for (const [tag] of source.matchAll(/<(?:img|source|script|link|a|meta|video)\b[^>]*>/gi)) {
      if (/^<meta/.test(tag)) {
        if (/property="og:image"/.test(tag)) links.push(tag.match(/content="([^"]+)"/)[1]);
        continue;
      }
      for (const [, value] of tag.matchAll(/\b(?:src|href|data-src|poster)="([^"]+)"/g)) {
        if (/^<a /.test(tag) && (new URL(value, origin).origin !== origin || !/\.[a-z0-9]+(?:\?|$)/i.test(value))) continue;
        if (tag.includes('rel="canonical"')) continue;
        links.push(value);
      }
      for (const [, set] of tag.matchAll(/\bsrcset="([^"]+)"/g)) {
        for (const item of set.split(',')) links.push(item.trim().split(/\s+/)[0]);
      }
    }
  } else if (file.endsWith('.css')) {
    for (const [, value] of source.matchAll(/url\(\s*['"]?([^'")\s]+)['"]?\s*\)/g)) {
      if (!value.startsWith('data:')) links.push(value);
    }
  } else {
    for (const [, value] of source.matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*)['"]([^'"]+)['"]/g)) links.push(value);
    // Check literal image sources in dynamically rendered local templates too.
    for (const [, value] of source.matchAll(/\b(?:src|poster)=["'](\/assets\/[^"'$\s]+)["']/g)) links.push(value);
  }
  return links;
}

test('the public landing page and the player ship with all their local dependencies', () => {
  const checked = new Set();
  function check(file) {
    if (checked.has(file)) return;
    checked.add(file);
    const absolute = path.join(frontend, file);
    assert.ok(absolute.startsWith(frontend + path.sep), file);
    assert.ok(fs.statSync(absolute).isFile() && fs.statSync(absolute).size > 0, file);
    if (!/\.(?:css|html|m?js)$/.test(file)) return;
    for (const link of references(file)) {
      const url = new URL(link, origin + '/' + file);
      assert.equal(url.origin, origin, `${file} depends on an external file: ${link}`);
      assert.doesNotMatch(url.pathname, /\/(?:output|tmp|landing-releases)\//);
      check(url.pathname.slice(1));
    }
  }
  for (const file of ['index.html','player.html','how-to-play.html','js/admin-demo-funnel.js','css/admin-demo-funnel.css']) check(file);
  assert.ok(checked.has('js/player/application.mjs'));
  assert.ok(checked.has('assets/home/share.jpg'));
  assert.ok(checked.has('assets/how-to-play/guide-poster.webp'));
  assert.ok(checked.has('assets/how-to-play/guide-walkthrough.mp4'));
  for (const asset of fs.readdirSync(path.join(frontend, 'assets/home'))) {
    if (/\.(?:woff2|webp|svg|jpe?g|ico)$/.test(asset)) {
      assert.ok(checked.has('assets/home/' + asset), 'Unreferenced home asset: ' + asset);
    }
  }
});

test('the landing has one address, one heading and a published sharing image', () => {
  assert.match(home, /<html lang="ru"/);
  assert.equal((home.match(/<h1\b/g) || []).length, 1);
  assert.match(home, /<title>Детектум[^<]*игра[^<]*<\/title>/i);
  assert.match(home, /rel="canonical" href="https:\/\/detektum.ru\/"/);
  for (const tag of ['title','description','image','url','type','image:width','image:height']) {
    assert.match(home, new RegExp(`property="og:${tag}"\\s+content="[^"]+"`));
  }
  assert.match(home, /property="og:image"\s+content="https:\/\/detektum.ru\/assets\/home\/share.jpg"/);
  assert.doesNotMatch(home, /<style\b|<script(?![^>]*\bsrc=)|\son(?:click|load)=|\bpreview-\d+\.css/i);
  assert.ok((home.match(/rel="stylesheet"/g) || []).length <= 2);
});

test('all demo links work before scripts load and all fragment links target real elements', () => {
  const ids = [...home.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'Duplicate id');
  for (const [, target] of home.matchAll(/(?:href="#|aria-labelledby="|aria-controls=")([^"]+)"/g)) {
    for (const name of target.split(/\s+/)) assert.ok(ids.includes(name), 'Unknown target: ' + name);
  }
  const places = new Set();
  for (const [link] of home.matchAll(/<a\b[^>]*\bdata-demo="[^"]+"[^>]*>/g)) {
    assert.match(link, /href="\/register\?demo=window-case"/);
    places.add(link.match(/data-demo="([^"]+)"/)[1]);
  }
  for (const key of ['hero','sticky','card','case','together','checkout','start','final']) {
    assert.ok(places.has(key), 'Missing demo link: ' + key);
  }
  assert.ok(ids.includes('demo'));
  assert.ok(home.indexOf('id="demo"') < home.indexOf('id="paid-case"'));
  for (const [tag] of home.matchAll(/<img\b[^>]*>/g)) {
    assert.match(tag, /\balt="/);
    if (tag.includes('data-src=') || tag.includes('id="image-preview-content"')) {
      assert.doesNotMatch(tag, /\ssrc=/);
    } else {
      assert.match(tag, /\bwidth="\d+"/);
      assert.match(tag, /\bheight="\d+"/);
      assert.match(tag, /loading="lazy"|fetchpriority="high"/);
    }
  }
});

test('the public guide works without a player session and offers a voluntary video and playable demo', () => {
  const server = fs.readFileSync(path.resolve(__dirname, '../backend/server.js'), 'utf8');
  assert.match(server, /app\.get\('\/how-to-play'[^\n]+frontend\/how-to-play\.html/);
  assert.match(guide, /<title>Как играть — Детектум<\/title>/);
  assert.doesNotMatch(guide, /<script\b|\bautoplay\b/);
  assert.equal((guide.match(/href="\/register\?demo=window-case"/g) || []).length, 2);
  assert.match(guide, /<video\s+controls\s+playsinline\s+preload="none"/);
  const ids = [...guide.matchAll(/\sid="([^"]+)"/g)].map(([, id]) => id);
  for (const [, target] of guide.matchAll(/(?:href="#|aria-labelledby=")([^"]+)"/g)) {
    assert.ok(ids.includes(target), 'Unknown guide fragment: ' + target);
  }
  for (const [imageTag] of guide.matchAll(/<img\b[^>]+>/g)) {
    assert.match(imageTag, /\balt="[^"]+"/);
    assert.match(imageTag, /\bloading="lazy"/);
    assert.match(imageTag, /\bwidth="1440"\s+height="810"/);
  }
});

test('cabinet link selects login or cabinet before rendering an intermediate page', async () => {
  const { cabinetEntryDestination } = require('../backend/services/cabinetEntry');
  const failure = status => { throw Object.assign(new Error('fixture'), { status }); };
  assert.equal(await cabinetEntryDestination('', () => assert.fail('guest requires no lookup')), '/account-login?next=%2Fprofile');
  assert.equal(await cabinetEntryDestination('expired', () => failure(401)), '/account-login?next=%2Fprofile');
  assert.equal(await cabinetEntryDestination('signed-in', () => ({ id: 1 })), '/profile');
  assert.equal(await cabinetEntryDestination('temporarily-unavailable', () => failure(503)), '/profile');
  for (const html of [home, guide]) assert.match(html, /href="\/api\/player\/open-cabinet"/);
});


test('only paid case details link to Telegram; cards open the descriptions', () => {
  const links = [...home.matchAll(/<a\b[^>]*data-pay="([^"]+)"[^>]*>Оплатить<\/a>/g)];
  assert.equal(links.length, 2);
  for (const product of ['borrowed-time', 'silence']) {
    assert.equal(links.filter(([, value]) => value === product).length, 1);
    const trigger = home.match(new RegExp('<button[^>]*data-case="' + product + '"[^>]*>'));
    assert.ok(trigger, product + ' detail button is missing');
    assert.match(trigger[0], /aria-haspopup="dialog"/);
    const id = trigger[0].match(/aria-controls="([^"]+)"/)[1];
    const dialog = home.match(new RegExp('<dialog[^>]*id="' + id + '"[^>]*>[\\s\\S]*?<\\/dialog>'));
    assert.ok(dialog, product + ' dialog is missing');
    assert.ok(dialog[0].includes('data-pay="' + product + '"'));
  }
  for (const [link] of links) {
    assert.match(link, /href="https:\/\/t\.me\/detektum"/);
    assert.match(link, /rel="noopener noreferrer"/);
  }
  assert.doesNotMatch(home, /Онлайн-оплата скоро/);
  assert.match(read('js/demo-attribution.js'), /landing_payment_click/);
});

test('player footer documents are accessible through a native closed disclosure', () => {
  const page = read('player.html');
  const disclosure = page.match(/<details class="footer-documents">([\s\S]*?)<\/details>/);
  assert.ok(disclosure, 'Footer disclosure must be closed by default');
  assert.match(disclosure[1], /<summary>[^<]+<\/summary>/);
  for (const link of ['/player-privacy.html','/player-terms.html','/player-purchase-terms.html','/admin-login']) {
    assert.ok(disclosure[1].includes('href="' + link + '"'), link);
  }
  const auth = read('js/player/auth.mjs');
  assert.match(auth, /name="accept_terms" required/);
  assert.match(auth, /name="accept_personal" required/);
  assert.match(auth, /href="\/player-consent\.html"/);
});
