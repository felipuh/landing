import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { after, before, test } from 'node:test';

process.env.LANDING_UPSTREAM_TIMEOUT_MS = '5000';
const { proxyPost } = await import('../landing-proxy.mjs');
let endpoint;
let calls = 0;
let closedSlow = 0;
const upstream = createServer(async (req, res) => {
  calls++;
  let raw = '';
  for await (const chunk of req) raw += chunk;
  const { scenario } = JSON.parse(raw);
  assert.equal(req.headers['x-api-key'], 'fixture-key');
  if (scenario === 'disconnect') return res.destroy();
  if (scenario === 'failure') return res.writeHead(500).end('private diagnostics');
  if (scenario === 'offline') return res.writeHead(503).end('private diagnostics');
  res.setHeader('Content-Type', 'application/json');
  if (scenario === 'slow' || scenario === 'silent') {
    if (scenario === 'slow') res.write('{"ok":');
    res.on('close', () => { closedSlow++; });
    return;
  }
  if (scenario === 'invalid') return res.end('<html>');
  if (scenario === 'validation') return res.writeHead(400).end('{"code":"missing_events","error":"missing"}');
  res.writeHead(201).end('{"ok":true,"created":1}');
});
const gateway = createServer((req, res) => proxyPost(req, res, {
  url: endpoint, key: req.url === '/missing' ? '' : 'fixture-key', missingKey: 'missing',
}));
let base;
async function listen(server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}
before(async () => { endpoint = await listen(upstream); base = await listen(gateway); });
after(async () => {
  await Promise.all([gateway, upstream].map(server => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  })));
});
function post(body, path = '/') {
  return fetch(base + path, { method: 'POST', body });
}
test('one POST per valid request, with safe gateway and contract responses', async () => {
  for (const [scenario, status] of [['success', 201], ['validation', 400], ['failure', 502],
    ['offline', 503], ['disconnect', 502], ['invalid', 502]]) {
    const before = calls;
    const res = await post(JSON.stringify({ scenario }));
    assert.equal(res.status, status, scenario);
    assert.doesNotMatch(await res.text(), /private diagnostics|fixture-key/);
    assert.equal(calls, before + 1);
  }
});
test('deadline cancels both silent upstream and stalled response body', async () => {
  await Promise.all(['silent', 'slow'].map(async scenario => {
    assert.equal((await post(JSON.stringify({ scenario }))).status, 504);
  }));
  assert.equal((await post('{}')).status, 201);
  assert.equal(closedSlow, 2);
});
test('rejects invalid, oversized and incomplete bodies before forwarding', async () => {
  const before = calls;
  for (const body of ['null', '[]', '{']) assert.equal((await post(body)).status, 400);
  assert.equal((await post('é'.repeat(530000))).status, 413);
  assert.equal((await post('{}', '/missing')).status, 503);
  const req = request(base, { method: 'POST', headers: { 'Content-Length': '100' } });
  req.on('error', () => {});
  req.write('{');
  await once(req, 'socket');
  req.destroy();
  assert.equal((await post('{}')).status, 201);
  assert.equal(calls, before + 1);
});
