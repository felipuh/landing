import { isIP } from 'node:net';

function address(value) {
  if (typeof value !== 'string' || value.includes('%')) return null;
  if (isIP(value) === 4) return value;
  if (isIP(value) !== 6) return null;
  const canonical = new URL('http://[' + value + ']').hostname.slice(1, -1);
  const mapped = /^::ffff:([a-f0-9]+):([a-f0-9]+)$/.exec(canonical);
  if (!mapped) return canonical;
  return mapped.slice(1).flatMap(hex => {
    const n = parseInt(hex, 16);
    return [n >> 8, n & 255];
  }).join('.');
}

export function identifyClient(config = '') {
  const trusted = new Set(config.split(',').map(ip => address(ip.trim())).filter(Boolean));
  return req => {
    const peer = address(req.socket.remoteAddress) || 'unknown';
    return trusted.has(peer) ? address(req.headers['x-real-ip']) || peer : peer;
  };
}

export function createLimiter({ windowMs = 900000, limit = 5, capacity = 10000, now = Date.now } = {}) {
  const clients = new Map();
  function sweep(time = now()) {
    let removed = 0;
    for (const [key, times] of clients) {
      if (times.at(-1) > time - windowMs || removed === 128) break;
      clients.delete(key);
      removed++;
    }
  }
  function allow(key) {
    const time = now();
    sweep(time);
    const recent = (clients.get(key) || []).filter(t => t > time - windowMs);
    if (recent.length >= limit || (!clients.has(key) && clients.size >= capacity)) return false;
    recent.push(time);
    clients.delete(key);
    clients.set(key, recent);
    return true;
  }
  return { allow, sweep, get size() { return clients.size; } };
}
