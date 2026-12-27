import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Scheduler } from './scheduler.mjs';
import { RequestError } from './jobs.mjs';

const MAX_BODY = 64 * 1024;
const json = (res, status, body) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};
function authorized(header, token) {
  if (typeof header !== 'string') return false;
  const a = Buffer.from(header), b = Buffer.from(`Bearer ${token}`);
  return a.length === b.length && timingSafeEqual(a, b);
}
async function body(req) {
  if (typeof req.headers['content-type'] !== 'string' ||
      !req.headers['content-type'].toLowerCase().startsWith('application/json')) {
    throw new RequestError(415, 'Expected application/json');
  }
  const chunks = [];
  let size = 0, tooLarge = false;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) tooLarge = true;
    if (!tooLarge) chunks.push(chunk);
  }
  if (tooLarge) throw new RequestError(413, 'Request is too large');
  let value;
  try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new RequestError(400, 'Invalid JSON'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new RequestError(400, 'Expected a JSON object');
  }
  return value;
}

export function createDispatcherHandler({ token, scheduler = new Scheduler() } = {}) {
  if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{24,128}$/.test(token)) {
    throw new Error('Supply a fresh demo token of at least 24 URL-safe characters');
  }
  return async (req, res) => {
    try {
      if (!authorized(req.headers.authorization, token)) throw new RequestError(401, 'Unauthorized');
      const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
      const method = req.method;
      const worker = pathname.match(/^\/workers\/([a-f0-9-]+)\/(heartbeat|claim|complete)$/);
      const job = pathname.match(/^\/jobs\/([a-f0-9-]+)$/);
      if (method === 'GET' && pathname === '/health') return json(res, 200, scheduler.stats());
      if (method === 'POST' && pathname === '/jobs') return json(res, 201, scheduler.submit(await body(req)));
      if (method === 'GET' && job) return json(res, 200, scheduler.get(job[1]));
      if (method === 'POST' && pathname === '/workers') {
        return json(res, 201, scheduler.register((await body(req)).capabilities));
      }
      if (method === 'POST' && worker) {
        const session = req.headers['x-worker-session'];
        const data = await body(req);
        const [ , id, action] = worker;
        if (action === 'heartbeat') return json(res, 200, scheduler.heartbeat(id, session));
        if (action === 'claim') return json(res, 200, { job: scheduler.claim(id, session) });
        if (action === 'complete') return json(res, 200, scheduler.complete(id, session, data));
      }
      throw new RequestError(404, 'Route not found');
    } catch (error) {
      if (!res.headersSent) json(res, error instanceof RequestError ? error.status : 500,
        { error: error instanceof RequestError ? error.message : 'Internal error' });
    }
  };
}

export async function startDispatcher({ token, scheduler = new Scheduler(), port = 0 } = {}) {
  const server = createServer(createDispatcherHandler({ token, scheduler }));
  server.requestTimeout = 10000;
  server.headersTimeout = 5000;
  server.maxHeadersCount = 30;
  // Always local-only. Exposing this prototype over the network is not supported.
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.removeListener('error', reject); resolve(); });
  });
  return {
    url: `http://127.0.0.1:${server.address().port}`, scheduler,
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { url, close } = await startDispatcher({ token: process.env.DEMO_TOKEN,
      port: Number(process.env.DEMO_PORT || 8080) });
    console.log(`Dispatcher listening on ${url} (local only)`);
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { close().catch(() => { process.exitCode = 1; }); });
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
