const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { LyricsSyncEngine } = require('../src/lyrics-sync');
const { ConfigStore } = require('../services/config-store');

function makeFakeContainer() {
  const elems = new Map();
  return {
    innerHTML: '',
    scrollTop: 0,
    scrollHeight: 600,
    clientHeight: 300,
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    addEventListener() {},
    querySelector(selector) {
      if (selector === '.lyric-line.active') {
        for (const el of elems.values()) {
          if (el._active) return el;
        }
        return null;
      }
      const match = selector.match(/data-index="(\d+)"/);
      if (match) {
        const idx = Number(match[1]);
        if (!elems.has(idx)) {
          elems.set(idx, {
            _active: false,
            offsetTop: idx * 40,
            clientHeight: 36,
            classList: {
              add(cls) { if (cls === 'active') this._parent._active = true; },
              remove(cls) { if (cls === 'active') this._parent._active = false; }
            }
          });
          elems.get(idx).classList._parent = elems.get(idx);
        }
        return elems.get(idx);
      }
      return null;
    }
  };
}

function runTests() {
  console.log('Running Lyrics Offset & Config Migration tests...');

  const container = makeFakeContainer();
  const observedActiveLines = [];
  const engine = new LyricsSyncEngine(container);
  engine.onActiveLineChange = (data) => observedActiveLines.push(data);
  engine.lines = [
    { timeMs: 1000, text: 'Line 0' },
    { timeMs: 3000, text: 'Line 1' },
    { timeMs: 5000, text: 'Line 2' }
  ];
  engine.isPlaying = false;
  engine.lastPositionMs = 2950;

  // Without offset, at 2950ms line 0 is active
  engine.syncPosition(2950 + engine.offsetMs);
  assert.strictEqual(engine.activeIndex, 0, 'Expected Line 0 at 2950ms with 0ms offset');

  // +100ms offset advances lyrics earlier -> 2950 + 100 = 3050ms -> Line 1
  assert.strictEqual(engine.setOffsetMs(100, true), 100);
  assert.strictEqual(engine.activeIndex, 1, 'Expected Line 1 after +100ms offset');
  assert.strictEqual(observedActiveLines[observedActiveLines.length - 1].line.text, 'Line 1');

  // -200ms offset delays lyrics later -> 2950 - 200 = 2750ms -> Line 0 immediately (bypasses hysteresis)
  assert.strictEqual(engine.setOffsetMs(-200, true), -200);
  assert.strictEqual(engine.activeIndex, 0, 'Expected immediate regression to Line 0 after -200ms offset');

  // Clamping and rounding to 100ms increments
  assert.strictEqual(engine.setOffsetMs(9999, false), 5000);
  assert.strictEqual(engine.setOffsetMs(-9999, false), -5000);
  assert.strictEqual(engine.setOffsetMs(240, false), 200);
  assert.strictEqual(engine.setOffsetMs(260, false), 300);

  // Per-line offset tests
  engine.setOffsetMs(0, false);
  engine.lastPositionMs = 2850;
  engine.syncPosition(2850);
  assert.strictEqual(engine.activeIndex, 0, 'Expected Line 0 at 2850ms before per-line offset');
  // Shift Line 1 (base 3000ms) earlier by -200ms -> effective 2800ms
  assert.strictEqual(engine.setLineOffset(1, -200, true), -200);
  assert.strictEqual(engine.lines[1].timeMs, 2800);
  assert.strictEqual(engine.activeIndex, 1, 'Expected Line 1 active after shifting Line 1 to 2800ms');
  // Reset Line 1 to 0ms -> back to 3000ms -> Line 0 active
  assert.strictEqual(engine.setLineOffset(1, 0, true), 0);
  assert.strictEqual(engine.lines[1].timeMs, 3000);
  assert.strictEqual(engine.activeIndex, 0, 'Expected Line 0 active after resetting Line 1');

  // Neighbor collision clamping (Line 0=1000, Line 1=3000, Line 2=5000)
  assert.strictEqual(engine.setLineOffset(1, -3000, false), -1900);
  assert.strictEqual(engine.lines[1].timeMs, 1100, 'Expected Line 1 clamped to 100ms after Line 0');
  assert.strictEqual(engine.setLineOffset(1, 3000, false), 1900);
  assert.strictEqual(engine.lines[1].timeMs, 4900, 'Expected Line 1 clamped to 100ms before Line 2');
  engine.setLineOffset(1, 0, false);

  engine.destroy();
  console.log('✓ LyricsSyncEngine timing offset (track + per-line) & active-line callback tests passed');

  // ConfigStore migration test
  const tempFile = path.join(os.tmpdir(), `lf-config-test-${Date.now()}.json`);
  fs.writeFileSync(tempFile, JSON.stringify({ theme: 'theme-nordic-frost' }), 'utf8');
  try {
    const store = new ConfigStore(tempFile);
    assert.deepStrictEqual(store.get('trackOffsets'), {}, 'Expected trackOffsets default {}');
    assert.deepStrictEqual(store.get('trackLineOffsets'), {}, 'Expected trackLineOffsets default {}');
    assert.strictEqual(store.get('compactMode'), false, 'Expected compactMode default false');
    assert.deepStrictEqual(store.get('compactBounds'), { x: null, y: null, width: 460, height: 58 });
    assert.strictEqual(store.get('preferredMediaAppId'), null, 'Expected preferredMediaAppId default null');
    console.log('✓ ConfigStore v1.3.0 migration tests passed');
  } finally {
    if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
  }

  console.log('All Lyrics Offset & Config Migration tests passed!');
}

runTests();
