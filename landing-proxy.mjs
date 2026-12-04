const MAX_BYTES = 1024 * 1024;
const configuredTimeout = Number(process.env.LANDING_UPSTREAM_TIMEOUT_MS || 8000);
const timeoutMs = Number.isFinite(configuredTimeout)
  ? Math.max(5000, Math.min(10000, configuredTimeout)) : 8000;

function json(res, status, payload) {
  if (res.destroyed) return;
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function failure(res, status, error) {
  json(res, status, { ok: false, error });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => fail(408), 15000);
    const fail = (status) => {
      clearTimeout(timer);
      chunks.length = 0;
      req.off('data', collect);
      reject(status);
    };
    function collect(chunk) {
      size += chunk.length;
      if (size > MAX_BYTES) fail(413);
      else chunks.push(chunk);
    }
    req.on('data', collect);
    req.once('error', () => fail(400));
    req.once('aborted', () => fail(400));
    req.once('end', () => {
      clearTimeout(timer);
      try {
        const payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
        if (!payload || Array.isArray(payload) || typeof payload !== 'object') return fail(400);
        resolve(payload);
      } catch {
        fail(400);
      }
    });
    if (Number(req.headers['content-length']) > MAX_BYTES) fail(413);
  });
}

export async function proxyPost(req, res, { url, key, missingKey, accept }) {
  let payload;
  try {
    payload = await readBody(req);
  } catch (status) {
    res.setHeader('Connection', 'close');
    return failure(res, status, { 400: 'invalid_json', 413: 'payload_too_large', 408: 'request_timeout' }[status]);
  }
  if (accept) {
    if (String(payload.website || '').trim()) return json(res, 201, { ok: true, accepted: true });
    if (!accept(req)) return failure(res, 429, 'rate_limit_exceeded');
  }
  if (!key) return failure(res, 503, missingKey);
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const upstream = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json', 'X-API-Key': key },
      body: JSON.stringify(payload),
    });
    if ([413, 429, 503, 504].includes(upstream.status)) {
      return failure(res, upstream.status, 'upstream_unavailable');
    }
    if (!upstream.ok && upstream.status !== 400) return failure(res, 502, 'bad_gateway');
    if (!/^application\/json\b/i.test(upstream.headers.get('content-type') || '')) {
      return failure(res, 502, 'bad_gateway');
    }
    const chunks = [];
    let size = 0;
    for await (const chunk of upstream.body) {
      size += chunk.length;
      if (size > MAX_BYTES) return failure(res, 502, 'bad_gateway');
      chunks.push(chunk);
    }
    const data = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)));
    if (upstream.status === 400) {
      if (!['validation_error', 'invalid_json', 'missing_events'].includes(data?.code)) {
        return failure(res, 502, 'bad_gateway');
      }
      return json(res, 400, { error: data.error, code: data.code, fields: data.fields });
    }
    if (data?.ok !== true) return failure(res, 502, 'bad_gateway');
    const fields = accept ? ['ok', 'created', 'request_id', 'status', 'accepted']
      : ['ok', 'created', 'rejected', 'campaign', 'received_at'];
    return json(res, upstream.status, Object.fromEntries(fields.filter(k => Object.hasOwn(data, k)).map(k => [k, data[k]])));
  } catch {
    return controller.signal.aborted ? failure(res, 504, 'gateway_timeout') : failure(res, 502, 'bad_gateway');
  } finally {
    clearTimeout(deadline);
    controller.abort();
  }
}
