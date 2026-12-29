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
console.log('ALL TESTS PASS (schedule, name safety, shoutout priority/text)');
