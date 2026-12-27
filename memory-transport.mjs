import { Readable } from 'node:stream';
import { createDispatcherHandler } from './server.mjs';
import { Scheduler } from './scheduler.mjs';

// An in-process transport for reproducible demos and tests. It drives the same
// request handler and uses standard Request/Response objects, but opens no socket.
export function createMemoryDispatcher({ token, scheduler = new Scheduler() }) {
  const url = 'http://127.0.0.1:8000';
  const handler = createDispatcherHandler({ token, scheduler });
  const transport = async (target, options = {}) => {
    const request = new Request(target, options);
    const parsed = new URL(request.url);
    if (parsed.origin !== url) throw new Error('Unexpected demo destination');
    const payload = Buffer.from(await request.arrayBuffer());
    const req = Object.assign(Readable.from(payload.length ? [payload] : []), {
      method: request.method, url: parsed.pathname + parsed.search,
      headers: Object.fromEntries(request.headers.entries()),
    });
    return new Promise((resolve, reject) => {
      const res = {
        headersSent: false,
        writeHead(status, headers) { this.headersSent = true; this.status = status; this.headers = headers; },
        end(body) { resolve(new Response(body, { status: this.status, headers: this.headers })); },
      };
      Promise.resolve(handler(req, res)).catch(reject);
    });
  };
  return { url, transport, scheduler, close: async () => {} };
}
