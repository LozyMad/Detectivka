const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

// Exercise the actual board event handlers without browser-specific synthetic input.
class Element {
  constructor(id) {
    this.id = id; this.style = { setProperty(name, value) { this[name] = value; } }; this.dataset = {}; this.hidden = true;
    this.clientWidth = 356; this.clientHeight = 620; this.clientLeft = 0; this.clientTop = 0;
    this.scrollLeft = 400; this.scrollTop = 300;
    this.events = new Map(); this.captures = new Set(); this.classes = new Set();
    this.classList = { add: c => this.classes.add(c), remove: c => this.classes.delete(c), contains: c => this.classes.has(c) };
  }
  addEventListener(name, callback) { if (!this.events.has(name)) this.events.set(name, []); this.events.get(name).push(callback); }
  set innerHTML(value) { this.html = value; this.htmlWrites = (this.htmlWrites || 0) + 1; this.segments = null; }
  get innerHTML() { return this.html || ''; }
  querySelectorAll(selector) {
    if (selector !== '.board-thread-segment') return [];
    if (!this.segments) this.segments = [...this.innerHTML.matchAll(/data-link-id="(\d+)"/g)].map(match => {
      const segment = new Element('segment'); segment.dataset.linkId = match[1]; return segment;
    });
    return this.segments;
  }
  async emit(name, event) { for (const callback of this.events.get(name) || []) await callback(event); }
  closest(selector) { return selector === '.investigation-note' && this.dataset.id ? this : null; }
  getBoundingClientRect() { return { left: 20, top: 100 }; }
  setPointerCapture(id) { this.captures.add(id); }
  hasPointerCapture(id) { return this.captures.has(id); }
  releasePointerCapture(id) { this.captures.delete(id); }
  focus() {}
}

async function test() {
  const elements = new Map(), requests = [], frames = new Map(), windowEvents = new Map();
  let frameId = 0, failDelete = false;
  const paintFrame = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(callback => callback()); };
  const element = id => { if (!elements.has(id)) elements.set(id, new Element(id)); return elements.get(id); };
  const sandbox = {
    document: { getElementById: element, addEventListener() {}, querySelector: () => null },
    window: { addEventListener(name, callback) { windowEvents.set(name, callback); } }, gameStorage: { getItem: () => 'test' },
    ResizeObserver: class { observe() {} disconnect() {} }, setTimeout: () => 0, clearTimeout() {},
    requestAnimationFrame: callback => { frames.set(++frameId, callback); return frameId; },
    cancelAnimationFrame: id => frames.delete(id), alert: () => {},
    confirm: () => { throw new Error('Deleting a thread must not ask for confirmation'); },
    fetch: async (url, options) => {
      requests.push({ url, ...options, data: options.body && JSON.parse(options.body) });
      if (failDelete && options.method === 'DELETE') {
        failDelete = false;
        return { ok: false, status: 503, json: async () => ({ error: 'Temporary error' }) };
      }
      return { ok: true, json: async () => ({ link: { id: 1, note_a: 10, note_b: 11 } }) };
    }
  };
  sandbox.window.gameNetwork = { fetch: sandbox.fetch };
  const source = fs.readFileSync('frontend/js/investigation-board.js', 'utf8')
    .replace('window.investigationBoard = { show, openFromTrip, hide: clearSelection };', 'window.investigationBoard = { show, openFromTrip, hide: clearSelection, init, state, threadPoints };');
  vm.runInNewContext(source, sandbox);
  const board = sandbox.window.investigationBoard;
  board.init();
  assert.equal((element('boardColorOptions').innerHTML.match(/type="radio"/g) || []).length, 5);
  board.state.notes = [{ id: 10, x: 950, y: 600, title: 'A' }, { id: 11, x: 1280, y: 600, title: 'B' }];
  const curve = board.threadPoints(...board.state.notes);
  const reversed = board.threadPoints(...board.state.notes.slice().reverse());
  assert.equal(curve[0].x, reversed.at(-1).x, 'a shared pin has the same anchor in either direction');
  assert.equal(curve[0].y, reversed.at(-1).y);
  const pin = curve[0], note = board.state.notes[0];
  assert.ok(Math.abs(Math.hypot(pin.x - note.x - 150, pin.y - note.y - 150) - 104) < 1e-8,
    'the thread attaches to the pin shaft in the artwork, accounting for note rotation');
  assert.ok(curve[4].y > (curve[0].y + curve.at(-1).y) / 2, 'the thread sags below its anchors');
  const slopes = curve.slice(1).map((p, i) => Math.atan2(p.y - curve[i].y, p.x - curve[i].x));
  assert.ok(slopes.slice(1).every((angle, i) => Math.abs(angle - slopes[i]) < .04),
    'neighboring thread pieces form a smooth bend rather than a central kink');
  board.state.zoom = .5;
  const viewport = element('boardViewport');
  const a = new Element('a'); a.dataset.id = '10';
  const b = new Element('b'); b.dataset.id = '11';
  async function pointer(type, id, x, y, target = viewport) {
    await viewport.emit(type, { type, pointerId: id, pointerType: 'touch', button: 0,
      clientX: x, clientY: y, target, preventDefault() {} });
  }
  const tap = async target => { await pointer('pointerdown', 1, 100, 200, target); await pointer('pointerup', 1, 100, 200, target); };
  await tap(a);
  assert.equal(board.state.pendingLink, 10);
  assert.equal(element('boardNoteOverlay').hidden, true);
  await tap(b);
  // selectNote initiates the async request from the pointer handler.
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.filter(r => r.url.endsWith('/links')).length, 1);
  assert.equal(board.state.pendingLink, null);
  assert.equal(board.state.links.length, 1);
  // Selecting an existing pair toggles the thread off, in either order.
  await tap(b); await tap(a);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(requests.filter(r => r.method === 'DELETE').length, 1);
  assert.equal(requests.filter(r => r.url.endsWith('/links')).length, 1);
  assert.equal(board.state.links.length, 0);
  assert.equal(board.state.pendingLink, null);
  await tap(a); await tap(b);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(board.state.links.length, 1);
  failDelete = true;
  await tap(a); await tap(b);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(board.state.links.length, 1, 'failed deletion preserves the existing thread');
  assert.equal(board.state.pendingLink, null);
  assert.equal(board.state.connecting, false);
  assert.equal(element('boardStatus').textContent, 'Temporary error');
  const threadTarget = { closest: () => ({ dataset: { linkId: '1' } }) };
  await element('boardThreads').emit('click', { target: threadTarget });
  assert.equal(board.state.links.length, 0, 'direct thread click still deletes without confirmation');
  await tap(a); await tap(b);
  await new Promise(resolve => setImmediate(resolve));
  await tap(a); await tap(a);
  assert.equal(board.state.pendingLink, null);

  const threads = element('boardThreads'), threadWrites = threads.htmlWrites;
  const segments = threads.querySelectorAll('.board-thread-segment');
  await pointer('pointerdown', 1, 100, 200, a);
  await pointer('pointermove', 1, 130, 210, a);
  await pointer('pointermove', 1, 160, 230, a);
  assert.equal(frames.size, 1, 'multiple moves paint once in the next frame');
  assert.equal(a.style.left, undefined, 'dragging does not change layout position on each move');
  paintFrame();
  assert.equal(a.style.transform, 'translate3d(60px, 30px, 0) rotate(var(--note-tilt))');
  assert.equal(threads.htmlWrites, threadWrites, 'dragging preserves existing thread DOM');
  assert.equal(threads.querySelectorAll('.board-thread-segment')[0], segments[0]);
  assert.ok(segments[0].style.transform, 'the existing thread follows the moving note');
  // Flush the last move even if pointerup arrives before the next animation frame.
  await pointer('pointermove', 1, 170, 235, a);
  await pointer('pointerup', 1, 160, 230, a);
  assert.equal(board.state.notes[0].x, 1090);
  assert.equal(board.state.notes[0].y, 670);
  assert.equal(a.style.left, 'calc(1090px * var(--board-zoom, 1))');
  assert.equal(a.style.top, 'calc(670px * var(--board-zoom, 1))');
  assert.equal(a.style.transform, '');
  assert.equal(frames.size, 0);
  assert.equal(requests.filter(r => r.url.endsWith('/position')).length, 1);
  assert.equal(board.state.pendingLink, null);

  const original = { ...board.state.notes[0] };
  viewport.scrollLeft = 400; viewport.scrollTop = 300;
  await pointer('pointerdown', 1, 100, 200, a);
  await pointer('pointermove', 1, 120, 200, a);
  assert.notEqual(board.state.notes[0].x, original.x);
  await pointer('pointerdown', 2, 220, 200);
  assert.equal(board.state.notes[0].x, original.x);
  assert.equal(frames.size, 0, 'a second finger cancels the pending drag frame');
  // Pinch anchor is the board point under the initial midpoint (170, 200).
  const pinchX = 170 - 20 - viewport.clientWidth / 2;
  const pinchY = 200 - 100 - viewport.clientHeight / 2;
  const anchorX = (400 + pinchX) / .5;
  const anchorY = (300 + pinchY) / .5;
  await pointer('pointermove', 1, 70, 200);
  await pointer('pointermove', 2, 270, 200);
  assert.equal(board.state.zoom, 1);
  assert.equal((viewport.scrollLeft + pinchX) / board.state.zoom, anchorX);
  assert.equal((viewport.scrollTop + pinchY) / board.state.zoom, anchorY);
  await pointer('pointerup', 2, 270, 200);
  await pointer('pointerup', 1, 70, 200);
  assert.equal(requests.filter(r => r.url.endsWith('/position')).length, 1);
  assert.equal(board.state.pendingLink, null);

  await pointer('pointerdown', 1, 100, 200);
  await pointer('pointerdown', 2, 200, 200);
  await pointer('pointermove', 2, 110, 200);
  assert.equal(board.state.zoom, .4);
  await pointer('pointermove', 2, 500, 200);
  assert.equal(board.state.zoom, 2.5);
  await pointer('pointercancel', 1, 100, 200);
  await pointer('pointercancel', 2, 500, 200);
  assert.equal(viewport.captures.size, 0);
  assert.equal(viewport.classList.contains('is-panning'), false);

  // Removing scrollbars while zooming out must not expose an untextured viewport strip.
  viewport.offsetWidth = viewport.clientWidth + 16;
  viewport.offsetHeight = viewport.clientHeight + 16;
  await element('boardZoomOut').emit('click', {});
  for (let i = 0; i < 20; i++) await element('boardZoomOut').emit('click', {});
  assert.equal(board.state.zoom, .4);
  assert.ok(board.state.width * .4 >= viewport.offsetWidth);
  assert.ok(board.state.height * .4 >= viewport.offsetHeight);
  // Rotation keeps the board point at the center of a manually positioned view.
  viewport.scrollLeft = 350; viewport.scrollTop = 120;
  const centeredPoint = [viewport.scrollLeft / board.state.zoom, viewport.scrollTop / board.state.zoom];
  viewport.clientWidth = 800; viewport.clientHeight = 300;
  viewport.offsetWidth = 816; viewport.offsetHeight = 316;
  windowEvents.get('resize')();
  assert.equal(viewport.scrollLeft / board.state.zoom, centeredPoint[0]);
  assert.equal(viewport.scrollTop / board.state.zoom, centeredPoint[1]);
  assert.equal(board.state.zoom, .4, 'rotation preserves a manually selected zoom');
  // In overview mode, rotation refits all papers instead of cutting the top/bottom notes off.
  await element('boardZoomReset').emit('click', {});
  viewport.clientWidth = 356; viewport.clientHeight = 620;
  viewport.offsetWidth = 372; viewport.offsetHeight = 636;
  windowEvents.get('resize')();
  paintFrame();
  for (const note of board.state.notes) {
    const left = note.x * board.state.zoom - viewport.scrollLeft + viewport.offsetWidth / 2;
    const top = note.y * board.state.zoom - viewport.scrollTop + viewport.offsetHeight / 2;
    assert.ok(left >= 0 && left + 300 * board.state.zoom <= viewport.clientWidth);
    assert.ok(top >= 0 && top + 300 * board.state.zoom <= viewport.clientHeight);
  }
  // Resume the gesture checks at the same manually chosen scale.
  for (let i = 0; i < 4; i++) await element('boardZoomOut').emit('click', {});
  assert.equal(board.state.zoom, .4);
  // The pushpin overlay routes dragging and taps to its paper and follows the coalesced paint.
  const fastenerTarget = { closest: selector => selector === '.board-note-fastener' ? { dataset: { noteId: '10' } } : null };
  sandbox.document.querySelector = selector => selector === '#boardNotes .investigation-note[data-id="10"]' ? a : null;
  const fastenerStartX = board.state.notes[0].x, fastenerStartY = board.state.notes[0].y;
  await pointer('pointerdown', 1, 100, 200, fastenerTarget);
  await pointer('pointermove', 1, 120, 208, fastenerTarget);
  paintFrame();
  assert.equal(board.state.notes[0].x, fastenerStartX + 50);
  assert.equal(board.state.notes[0].y, fastenerStartY + 20);
  assert.equal(element('boardFastener10').style.left, `calc(${board.state.notes[0].x}px * var(--board-zoom, 1))`);
  assert.equal(element('boardFastener10').style.top, `calc(${board.state.notes[0].y}px * var(--board-zoom, 1))`);
  assert.ok(a.style.transform.includes('translate3d(20px, 8px, 0)'));
  await pointer('pointerup', 1, 120, 208, fastenerTarget);
  assert.equal(a.style.left, `calc(${board.state.notes[0].x}px * var(--board-zoom, 1))`);
  assert.equal(a.style.top, `calc(${board.state.notes[0].y}px * var(--board-zoom, 1))`);
  await tap(fastenerTarget);
  assert.equal(board.state.pendingLink, 10, 'a pushpin tap selects its note');
  await tap(fastenerTarget);
  assert.equal(board.state.pendingLink, null, 'a second pushpin tap cancels selection');
  board.state.notes[0].color = 'orange';
  board.state.notes[1].color = 'mint';
  const beforeHide = element('boardNotes').innerHTML;
  board.hide();
  assert.equal(element('boardNotes').innerHTML, beforeHide, 'leaving the board preserves loaded card DOM');
  await tap(fastenerTarget);
  assert.match(element('boardNotes').innerHTML, /data-id="10" data-color="yellow"/);
  assert.match(element('boardNotes').innerHTML, /data-id="11" data-color="green"/);
  assert.equal(board.state.notes[0].color, 'orange', 'rendering preserves saved legacy notes');
  assert.equal(board.state.notes[1].color, 'mint');
  assert.match(element('boardFasteners').innerHTML, /class="board-note-fastener"/, 'the cropped pushpins render above threads');
  board.hide();
  const resizeTarget = { closest: selector => selector === '.board-note-resize' ? {} : selector === '.investigation-note' ? a : null };
  board.state.zoom = .5;
  Object.assign(board.state.notes[0], { application_number: 4, application_address_id: 50, application_file_id: 'photo.jpg', width: 300, height: 229 });
  const originalX = board.state.notes[0].x;
  await pointer('pointerdown', 1, 100, 200, resizeTarget);
  await pointer('pointermove', 1, 200, 260, resizeTarget); paintFrame();
  await pointer('pointerup', 1, 200, 260, resizeTarget);
  const resized = board.state.notes[0];
  assert.ok(resized.width > 490 && resized.height > 350, 'size follows the pointer at half zoom');
  assert.equal(resized.x, originalX, 'resizing never moves the note');
  assert.ok(requests.some(r => r.url === '/api/game/board/notes/10/size' && r.data.width === resized.width));
  const savedWidth = resized.width, savedHeight = resized.height;
  await pointer('pointerdown', 1, 100, 200, resizeTarget);
  await pointer('pointermove', 1, 200, 300, resizeTarget); paintFrame();
  await pointer('pointercancel', 1, 200, 300, resizeTarget);
  assert.equal(resized.width, savedWidth); assert.equal(resized.height, savedHeight);
  Object.assign(resized, { application_number: 4, application_address_id: 50, application_file_id: 'photo.jpg' });
  const opened = [];
  sandbox.openApplicationFolder = (...args) => opened.push(args);
  await tap(a); assert.equal(opened.length, 0, 'single tap still selects for threads');
  await tap(a); assert.equal(opened.length, 1, 'double tap opens the document');
  assert.deepEqual(opened[0], [50, 4, '', false, 'photo.jpg']);
  assert.equal(board.state.pendingLink, null, 'opening clears the pending thread');
  console.log('PASS: link toggling, deletion without confirmation, failure recovery, coalesced drag frames, thread reuse, drag/save, pushpin drag/tap, pinch anchor, rotation, overview refit and cancellation');
}
test().catch(error => { console.error(error); process.exitCode = 1; });

