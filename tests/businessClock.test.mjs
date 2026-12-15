import test from 'node:test';
import assert from 'node:assert/strict';
import { createBusinessClock, businessClock, businessNow, businessDateInput, todayInputDate, businessCalendarDate, businessDayStart, nextBusinessDayStart, localCalendarInput } from '../src/lib/businessClock.js';

test('a new clock never falls back to the device clock before synchronization', () => {
  const clock = createBusinessClock(() => 0);
  assert.equal(clock.isReady(), false);
  assert.throws(() => clock.now(), /not been checked/);
});

test('server time advances using a monotonic timer, even when device time changes', () => {
  let elapsed = 100;
  const clock = createBusinessClock(() => elapsed);
  clock.synchronize('2026-12-14T03:30:00Z', 100, 100);
  const originalNow = Date.now;
  try {
    Date.now = () => Date.parse('1999-01-01T00:00:00Z');
    assert.equal(clock.now().toISOString(), '2026-12-14T03:30:00.000Z');
    Date.now = () => Date.parse('2099-01-01T00:00:00Z');
    elapsed += 120000;
    assert.equal(clock.now().toISOString(), '2026-12-14T03:32:00.000Z');
  } finally { Date.now = originalNow; }
});

test('network latency is compensated and a fresh server sample replaces the anchor', () => {
  let elapsed = 200;
  const clock = createBusinessClock(() => elapsed);
  clock.synchronize('2026-12-14T00:00:00Z', 100, 200);
  assert.equal(clock.now().toISOString(), '2026-12-14T00:00:00.050Z');
  elapsed = 300;
  clock.synchronize('2026-12-14T01:00:00Z', 300, 300);
  assert.equal(clock.now().toISOString(), '2026-12-14T01:00:00.000Z');
});

test('bad clock samples are rejected without replacing a valid anchor', () => {
  const clock = createBusinessClock(() => 0);
  clock.synchronize('2026-12-14T00:00:00Z', 0, 0);
  for (const args of [['invalid', 0, 0], [null, 0, 0], ['2026-12-14', 2, 1]]) {
    assert.throws(() => clock.synchronize(...args), /invalid time/);
  }
  assert.equal(clock.now().toISOString(), '2026-12-14T00:00:00.000Z');
});

test('Sri Lanka dates roll over at 18:30 UTC, including New Year and leap day', () => {
  assert.equal(businessDateInput('2026-12-31T18:29:59Z'), '2026-12-31');
  assert.equal(businessDateInput('2026-12-31T18:30:00Z'), '2027-01-01');
  assert.equal(businessDateInput('2028-02-28T18:30:00Z'), '2028-02-29');
  assert.equal(businessDateInput('2028-02-29T18:30:00Z'), '2028-03-01');
});

test('explicit dates are preserved, while timestamp dates are shown in Sri Lanka', () => {
  assert.equal(businessDateInput('2021-05-03'), '2021-05-03');
  assert.equal(businessDateInput('2026-12-13T23:30:00-08:00'), '2026-12-14');
  assert.equal(businessDateInput(''), '');
  assert.equal(businessDateInput('invalid'), '');
});

test('report boundaries are Sri Lanka midnight regardless of device timezone', () => {
  const original = process.env.TZ;
  try {
    for (const zone of ['UTC', 'America/Los_Angeles', 'Pacific/Honolulu', 'Asia/Tokyo']) {
      process.env.TZ = zone;
      assert.equal(businessDayStart('2026-12-14').toISOString(), '2026-12-13T18:30:00.000Z');
      assert.equal(nextBusinessDayStart('2026-12-31').toISOString(), '2026-12-31T18:30:00.000Z');
      assert.equal(nextBusinessDayStart('2028-02-29').toISOString(), '2028-02-29T18:30:00.000Z');
    }
  } finally { if (original === undefined) delete process.env.TZ; else process.env.TZ = original; }
});

test('shared date defaults and calendar arithmetic use the sampled server date', () => {
  businessClock.synchronize('2026-12-31T20:00:00Z', performance.now(), performance.now());
  assert.equal(todayInputDate(), '2027-01-01');
  assert.equal(businessDateInput(businessNow()), '2027-01-01');
  assert.equal(localCalendarInput(businessCalendarDate()), '2027-01-01');
});
