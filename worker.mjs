import { pathToFileURL } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { executeJob } from './jobs.mjs';

export class ApiClient {
  constructor(url, token, { transport = fetch } = {}) {
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1' || endpoint.username ||
      endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash) {
      throw new Error('This demo only supports a local dispatcher at http://127.0.0.1:<port>');
    }
    this.url = endpoint.origin;
    this.token = token;
    this.session = undefined;
    this.transport = transport;
  }
  async request(path, data) {
    const headers = { Authorization: `Bearer ${this.token}` };
    if (this.session) headers['X-Worker-Session'] = this.session;
    if (data !== undefined) headers['Content-Type'] = 'application/json';
    const response = await this.transport(this.url + path, {
      method: data === undefined ? 'GET' : 'POST', headers,
      body: data === undefined ? undefined : JSON.stringify(data),
      signal: AbortSignal.timeout(5000), redirect: 'error',
    });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error(result.error || `Request failed (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return result;
  }
}

export class Worker {
  constructor(url, token, capabilities, options) {
    this.client = new ApiClient(url, token, options);
    this.capabilities = [...capabilities];
    this.workerId = null;
  }
  async enroll() {
    const record = await this.client.request('/workers', { capabilities: this.capabilities });
    this.workerId = record.workerId;
    this.client.session = record.session;
  }
  async step() {
    if (!this.workerId) await this.enroll();
    const base = `/workers/${this.workerId}`;
    await this.client.request(`${base}/heartbeat`, {});
    const { job } = await this.client.request(`${base}/claim`, {});
    if (!job) return false;
    const report = { jobId: job.id, leaseToken: job.leaseToken, ok: false };
    try { report.result = executeJob(job.kind, job.payload); report.ok = true; }
    catch { /* Report only generic failure, not input values or a stack trace. */ }
    try { await this.client.request(`${base}/complete`, report); }
    catch (error) { if (error.status !== 409) throw error; }
    return true;
  }
  async run({ signal, pollMs = 250 } = {}) {
    let delay = pollMs;
    while (!signal?.aborted) {
      try { await this.step(); delay = pollMs; }
      catch (error) {
        // A stale enrollment is replaced; transient failures use bounded reconnect backoff.
        if (error.status === 401) { this.workerId = null; this.client.session = undefined; }
        delay = Math.min(delay * 2, 2000);
      }
      try { await sleep(delay, undefined, { signal }); }
      catch (error) { if (error.name !== 'AbortError') throw error; }
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const controller = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => controller.abort());
  try {
    const token = process.env.DEMO_TOKEN;
    if (!token) throw new Error('DEMO_TOKEN is required');
    const worker = new Worker(process.env.DEMO_URL || 'http://127.0.0.1:8080', token,
      (process.argv[2] || 'math,text').split(','));
    // Fail fast on initial enrollment rather than silently retry a bad configuration.
    await worker.enroll();
    console.log('Worker enrolled; polling for allowlisted jobs.');
    await worker.run({ signal: controller.signal });
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
