'use strict';
const assert = require('assert');
process.env.DRY_RUN = '1';
const e = require('./encoder.js');
// schedule window 18:00-24:00 IST
assert.strictEqual(e.inWindow(17 * 60 + 59), false);
assert.strictEqual(e.inWindow(18 * 60), true);
assert.strictEqual(e.inWindow(23 * 60 + 59), true);
assert.strictEqual(e.inWindow(0), false);
assert.strictEqual(e.minutesUntilStart(17 * 60), 60);
assert.strictEqual(e.minutesUntilStart(30), 17 * 60 + 30);
// name safety
assert.strictEqual(e.sanitizeName('  Rahul   Sharma '), 'Rahul Sharma');
assert.strictEqual(e.sanitizeName('http://spam.example'), null);
assert.strictEqual(e.sanitizeName(''), null);
assert.ok(e.sanitizeName('Priya @#$ Das').length <= 40);
// shoutout text + priority: gift before subscribe
assert.ok(e.shoutoutFor({ type: 'gift', name: 'Priya', amount: '₹40' }).speech.includes('Priya'));
assert.ok(e.shoutoutFor({ type: 'gift', name: 'P' }).priority <
          e.shoutoutFor({ type: 'subscribe', name: 'R' }).priority);
assert.ok(e.shoutoutFor({ type: 'subscribe', name: 'Rahul' }).speech.includes('Rahul'));
// donation shoutout poller: baseline purana announce nahi, naya ek baar
(async () => {
  const t0 = new Date().toISOString();
  let payload = { serverTime: t0, shoutouts: [
    { id: 'old1', name: 'Purana Donor', amountRupees: 10, at: t0 }] };
  const fakeFetch = async () => ({ json: async () => payload });
  const r1 = await e.donationPollOnce(fakeFetch);
  assert.strictEqual(r1.baseline, true);
  assert.strictEqual(r1.announced, 0);
  const t1 = new Date(Date.now() + 1000).toISOString();
  payload = { serverTime: t1, shoutouts: [
    { id: 'old1', name: 'Purana Donor', amountRupees: 10, at: t0 },
    { id: 'new1', name: 'Priya Das', amountRupees: 50, at: t1 }] };
  const before = e.state.eventsSeen;
  const r2 = await e.donationPollOnce(fakeFetch);
  assert.strictEqual(r2.announced, 1);
  assert.strictEqual(e.state.eventsSeen, before + 1);
  const r3 = await e.donationPollOnce(fakeFetch); // dobara poll = dobara announce nahi
  assert.strictEqual(r3.announced, 0);
  console.log('ALL TESTS PASS (schedule, name safety, shoutout priority/text, donation poller)');
  process.exit(0);
})().catch((err) => { console.error(err); process.exit(1); });
