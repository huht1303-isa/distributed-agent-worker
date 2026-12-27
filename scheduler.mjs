import { randomUUID, randomBytes, timingSafeEqual } from 'node:crypto';
import { capabilities, validateJob, validateResult, RequestError } from './jobs.mjs';

const copy = value => structuredClone(value);
const equalSecret = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

function boundedInt(value, min, max, name) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RequestError(400, `${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

export class Scheduler {
  #jobs = new Map();
  #workers = new Map();
  #requests = new Map();

  constructor({ clock = Date.now, leaseMs = 5000, heartbeatMs = 15000,
    maxJobs = 10000, maxWorkers = 1000 } = {}) {
    this.clock = clock;
    this.leaseMs = boundedInt(leaseMs, 1, 3600000, 'leaseMs');
    this.heartbeatMs = boundedInt(heartbeatMs, 1, 3600000, 'heartbeatMs');
    this.maxJobs = boundedInt(maxJobs, 1, 100000, 'maxJobs');
    this.maxWorkers = boundedInt(maxWorkers, 1, 100000, 'maxWorkers');
  }

  register(requested) {
    this.sweep();
    if (!Array.isArray(requested) || requested.length === 0 ||
        requested.length > capabilities.length ||
        requested.some(value => !capabilities.includes(value))) {
      throw new RequestError(400, 'Declare one or more supported capabilities');
    }
    if (this.#workers.size >= this.maxWorkers) throw new RequestError(503, 'Worker limit reached');
    const worker = {
      id: randomUUID(), session: randomBytes(32).toString('hex'),
      capabilities: [...new Set(requested)], lastSeenAt: this.clock(),
    };
    this.#workers.set(worker.id, worker);
    return { workerId: worker.id, session: worker.session };
  }

  #authenticate(workerId, session) {
    const worker = this.#workers.get(workerId);
    if (!worker || !equalSecret(worker.session, session)) {
      throw new RequestError(401, 'Invalid worker session');
    }
    return worker;
  }

  heartbeat(workerId, session) {
    this.sweep();
    const worker = this.#authenticate(workerId, session);
    worker.lastSeenAt = this.clock();
    return { ok: true };
  }

  submit({ kind, payload, maxAttempts = 3, requestKey } = {}) {
    this.sweep();
    const checked = validateJob(kind, payload);
    boundedInt(maxAttempts, 1, 5, 'maxAttempts');
    if (requestKey !== undefined && (typeof requestKey !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,80}$/.test(requestKey))) {
      throw new RequestError(400, 'Invalid requestKey');
    }
    const fingerprint = JSON.stringify([kind, checked.payload, maxAttempts]);
    if (requestKey !== undefined && this.#requests.has(requestKey)) {
      const previous = this.#requests.get(requestKey);
      if (previous.fingerprint !== fingerprint) throw new RequestError(409, 'requestKey already used for a different job');
      return this.get(previous.id);
    }
    if (this.#jobs.size >= this.maxJobs) throw new RequestError(503, 'Job limit reached');
    const now = this.clock();
    const job = {
      id: randomUUID(), kind, payload: checked.payload, capability: checked.capability,
      state: 'queued', attempts: 0, maxAttempts, createdAt: now, updatedAt: now,
      lease: null, result: null, error: null,
    };
    this.#jobs.set(job.id, job);
    if (requestKey !== undefined) this.#requests.set(requestKey, { id: job.id, fingerprint });
    return this.get(job.id);
  }

  #view(job) {
    // Public status deliberately excludes worker credentials, lease tokens, and input payloads.
    return copy({ id: job.id, kind: job.kind, state: job.state, attempts: job.attempts,
      maxAttempts: job.maxAttempts, createdAt: job.createdAt, updatedAt: job.updatedAt,
      result: job.result, error: job.error });
  }

  get(id) {
    this.sweep();
    const job = this.#jobs.get(id);
    if (!job) throw new RequestError(404, 'Job not found');
    return this.#view(job);
  }

  claim(workerId, session) {
    this.sweep();
    const worker = this.#authenticate(workerId, session);
    worker.lastSeenAt = this.clock();
    // A worker has one active slot; the coordinator mutates state synchronously.
    if ([...this.#jobs.values()].some(j => j.lease?.workerId === workerId)) return null;
    const job = [...this.#jobs.values()].find(j => j.state === 'queued' && worker.capabilities.includes(j.capability));
    if (!job) return null;
    const now = this.clock();
    job.state = 'leased';
    job.attempts++;
    job.updatedAt = now;
    job.lease = { workerId, token: randomBytes(24).toString('hex'), expiresAt: now + this.leaseMs };
    return copy({ id: job.id, kind: job.kind, payload: job.payload,
      attempt: job.attempts, leaseToken: job.lease.token, expiresAt: job.lease.expiresAt });
  }

  #retryOrFail(job, reason, now) {
    job.state = job.attempts < job.maxAttempts ? 'queued' : 'failed';
    job.lease = null;
    job.result = null;
    job.error = reason;
    job.updatedAt = now;
  }

  // A completion must match the active lease. Late results cannot overwrite a new attempt.
  complete(workerId, session, { jobId, leaseToken, ok, result } = {}) {
    this.sweep();
    this.#authenticate(workerId, session);
    const job = this.#jobs.get(jobId);
    if (!job || job.state !== 'leased' || job.lease.workerId !== workerId ||
        !equalSecret(job.lease.token, leaseToken)) {
      throw new RequestError(409, 'Lease is no longer active');
    }
    if (typeof ok !== 'boolean') throw new RequestError(400, 'ok must be a boolean');
    const now = this.clock();
    if (ok) {
      const checkedResult = validateResult(job.kind, result);
      job.state = 'succeeded';
      job.result = checkedResult;
      job.error = null;
      job.lease = null;
      job.updatedAt = now;
    } else {
      // Retain only a generic failure reason, never a worker's arbitrary error or stack trace.
      this.#retryOrFail(job, 'worker reported failure', now);
    }
    return this.#view(job);
  }

  sweep() {
    const now = this.clock();
    for (const [workerId, worker] of this.#workers) {
      if (now - worker.lastSeenAt >= this.heartbeatMs) this.#workers.delete(workerId);
    }
    for (const job of this.#jobs.values()) {
      if (job.state === 'leased' &&
          (now >= job.lease.expiresAt || !this.#workers.has(job.lease.workerId))) {
        this.#retryOrFail(job, 'lease or worker heartbeat expired', now);
      }
    }
  }

  stats() {
    this.sweep();
    const states = { queued: 0, leased: 0, succeeded: 0, failed: 0 };
    for (const job of this.#jobs.values()) states[job.state]++;
    return { workers: this.#workers.size, jobs: states };
  }
}
