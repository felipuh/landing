import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLimiter, identifyClient } from '../rate-limit.mjs';

test('identity accepts a single IP from an exact trusted peer', () => {
  const identify = identifyClient('::1,127.0.0.1');
  const client = (peer, real, forwarded) => identify({ socket: { remoteAddress: peer },
    headers: { 'x-real-ip': real, 'x-forwarded-for': forwarded } });
  assert.equal(client('192.0.2.1', '192.0.2.2'), '192.0.2.1');
  assert.equal(client('::ffff:127.0.0.1', '2001:0db8::1'), '2001:db8::1');
  assert.equal(client('::1', '::ffff:c000:0201'), '192.0.2.1');
  assert.equal(client('::1', 'invalid, 192.0.2.2', '192.0.2.2'), '::1');
  assert.equal(client('::1', undefined, '192.0.2.2'), '::1');
});
test('sliding quota, cap and bounded expiry preserve active clients', () => {
  let t = 0;
  const limiter = createLimiter({ windowMs: 100, capacity: 256, limit: 2, now: () => t });
  for (let i = 0; i < 256; i++) assert.ok(limiter.allow(i));
  assert.equal(limiter.allow(256), false);
  t = 50;
  assert.ok(limiter.allow(0));
  assert.equal(limiter.allow(0), false);
  t = 100;
  limiter.sweep();
  assert.equal(limiter.size, 128);
  limiter.sweep();
  assert.equal(limiter.size, 1);
  assert.ok(limiter.allow(0));
  assert.equal(limiter.allow(0), false);
  t = 200;
  limiter.sweep();
  assert.equal(limiter.size, 0);
});
