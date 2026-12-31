import assert from 'node:assert/strict';
import test from 'node:test';
import { startOperatorAutoLock } from '../src/lib/operatorAutoLock.js';

const fiveMinutes = 300000;
const flush = () => new Promise((resolve) => setImmediate(resolve));

function setup(respond = async () => ({ error: null })) {
  let time = 0;
  let interval;
  let expires;
  const listeners = new Map();
  const renewals = [];
  const locks = [];
  const target = {
    addEventListener(event, handler, options) { listeners.set(event, { handler, options }); },
    removeEventListener(event) { listeners.delete(event); },
    setInterval(callback) { interval = callback; return 1; },
    clearInterval() { interval = undefined; },
    setTimeout(callback, ms) { expires = { at: time + ms, callback }; return 2; },
    clearTimeout() { expires = undefined; }
  };
  const stop = startOperatorAutoLock({
    target, idleMs: fiveMinutes, now: () => time,
    renew(signal) { renewals.push(time); return respond(signal); },
    onIdle: () => locks.push('idle'), onSessionEnded: () => locks.push('session ended')
  });
  return {
    renewals, locks, listeners, stop,
    input(type, isTrusted = true) { listeners.get(type)?.handler({ isTrusted }); },
    advance(at) {
      time = at;
      if (expires && expires.at <= at) expires.callback();
      interval?.();
    }
  };
}

test('scrolling and native search input keep the operator active, idle still locks', async () => {
  const pos = setup();
  assert.equal(pos.listeners.get('input').options.capture, true);
  for (let time = 0; time <= 360000; time += 15000) {
    pos.advance(time);
    pos.input(time % 30000 === 0 ? 'input' : 'wheel');
    await flush();
  }
  assert.deepEqual(pos.locks, []);
  assert.ok(pos.renewals.at(-1) >= 330000);
  pos.advance(659999);
  assert.deepEqual(pos.locks, []);
  pos.advance(660000);
  assert.deepEqual(pos.locks, ['idle']);
});

test('a temporary renewal failure retries without locking an active operator', async () => {
  let attempt = 0;
  const pos = setup(async () => ++attempt === 1 ? { error: { message: 'Failed to fetch' }, status: 0 } : { error: null });
  pos.input('keydown');
  await flush();
  assert.deepEqual(pos.locks, []);
  pos.advance(4999);
  assert.deepEqual(pos.renewals, [0]);
  pos.advance(5000);
  await flush();
  assert.deepEqual(pos.renewals, [0, 5000]);
  assert.deepEqual(pos.locks, []);
  pos.stop();
});

test('an explicit server lock or auth rejection returns to the PIN screen', async () => {
  for (const response of [{ error: { message: 'POS is locked' }, status: 400 }, { error: { message: 'Invalid JWT' }, status: 401 }]) {
    const pos = setup(async () => response);
    pos.input('pointerdown');
    await flush();
    assert.deepEqual(pos.locks, ['session ended']);
  }
});

test('a hanging renewal times out and prolonged failures cannot keep a session unlocked', async () => {
  const pos = setup((signal) => new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
  pos.input('wheel');
  pos.advance(8000);
  await flush();
  pos.advance(13000);
  assert.deepEqual(pos.renewals, [0, 13000]);
  for (let time = 23000; time < fiveMinutes; time += 10000) {
    pos.advance(time);
    pos.input('input');
    await flush();
  }
  pos.advance(fiveMinutes);
  assert.deepEqual(pos.locks, ['session ended']);
  await flush();
});

test('synthetic events do not renew the session and late callbacks are ignored after cleanup', async () => {
  const idle = setup();
  idle.advance(100000);
  idle.input('input', false);
  idle.advance(fiveMinutes);
  assert.deepEqual(idle.renewals, []);
  assert.deepEqual(idle.locks, ['idle']);

  let respond;
  const removed = setup(() => new Promise((resolve) => { respond = resolve; }));
  removed.input('keydown');
  removed.stop();
  respond({ error: { message: 'POS is locked' }, status: 400 });
  await flush();
  assert.deepEqual(removed.locks, []);
});
