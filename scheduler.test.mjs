import test from 'node:test';
import assert from 'node:assert/strict';
import { Scheduler } from './scheduler.mjs';

function fixture(options = {}) {
  let now = 1000;
  const queue = new Scheduler({ clock: () => now, leaseMs: 10, heartbeatMs: 30, ...options });
  const worker = (...caps) => queue.register(caps);
  const submit = (options = {}) => queue.submit({ kind: 'sum', payload: { values: [1, 2] }, ...options });
  const claim = w => queue.claim(w.workerId, w.session);
  const complete = (w, job, ok = true) => queue.complete(w.workerId, w.session,
    { jobId: job.id, leaseToken: job.leaseToken, ok, result: { total: 3 } });
  return { queue, worker, submit, claim, complete, advance: delta => { now += delta; } };
}

test('capability matching and one active lease per worker', () => {
  const { worker, claim, submit, complete, queue } = fixture();
  const math = worker('math'), text = worker('text');
  const first = submit(), second = submit();
  assert.equal(claim(text), null);
  const lease = claim(math);
  assert.equal(lease.id, first.id);
  assert.equal(claim(math), null);
  assert.equal(complete(math, lease).state, 'succeeded');
  assert.equal(claim(math).id, second.id);
  assert.equal(queue.get(first.id).result.total, 3);
});

test('different workers cannot claim the same job', () => {
  const { worker, claim, submit } = fixture();
  const a = worker('math'), b = worker('math');
  submit(); assert.ok(claim(a)); assert.equal(claim(b), null);
});

test('expired lease is retried and stale completion is rejected', () => {
  const { worker, claim, submit, complete, advance, queue } = fixture();
  const first = worker('math'), second = worker('math');
  const job = submit(); const stale = claim(first);
  advance(11); const fresh = claim(second);
  assert.equal(fresh.id, job.id); assert.equal(fresh.attempt, 2);
  assert.throws(() => complete(first, stale), { status: 409 });
  complete(second, fresh);
  assert.equal(queue.get(job.id).state, 'succeeded');
});

test('heartbeat expiry frees a lease and invalidates worker enrollment', () => {
  const { worker, claim, submit, advance, queue } = fixture({ leaseMs: 100, heartbeatMs: 10 });
  const lost = worker('math'); const job = submit(); claim(lost); advance(11);
  assert.equal(queue.get(job.id).state, 'queued');
  assert.throws(() => queue.heartbeat(lost.workerId, lost.session), { status: 401 });
  assert.equal(claim(worker('math')).id, job.id);
});

test('heartbeat refresh keeps enrollment alive', () => {
  const { worker, advance, queue } = fixture(); const w = worker('math');
  advance(20); queue.heartbeat(w.workerId, w.session); advance(20);
  assert.equal(queue.stats().workers, 1);
});

test('failed jobs retry up to the configured limit', () => {
  const { worker, submit, claim, complete, queue } = fixture();
  const w = worker('math'); const job = submit({ maxAttempts: 2 });
  complete(w, claim(w), false); assert.equal(queue.get(job.id).state, 'queued');
  complete(w, claim(w), false); assert.equal(queue.get(job.id).state, 'failed');
  assert.equal(claim(w), null);
});

test('idempotency key accepts a repeat and rejects a conflicting request', () => {
  const { submit } = fixture();
  const a = submit({ requestKey: 'same' });
  assert.equal(submit({ requestKey: 'same' }).id, a.id);
  assert.throws(() => submit({ requestKey: 'same', payload: { values: [9] } }), { status: 409 });
});

test('credentials and lease tokens are absent from status', () => {
  const { queue, worker, submit, claim } = fixture(); const w = worker('math');
  const job = submit(); const lease = claim(w);
  const data = JSON.stringify(queue.get(job.id));
  assert.ok(!data.includes(w.session)); assert.ok(!data.includes(lease.leaseToken));
  assert.ok(!Object.hasOwn(queue.get(job.id), 'payload'));
  assert.throws(() => queue.heartbeat(w.workerId, 'incorrect'), { status: 401 });
});

test('rejects unsafe job types and malformed inputs', () => {
  const { queue } = fixture();
  assert.throws(() => queue.submit({ kind: 'shell', payload: {} }), { status: 400 });
  assert.throws(() => queue.submit({ kind: 'sum', payload: { values: [1.5] } }), { status: 400 });
  assert.throws(() => queue.register(['unknown']), { status: 400 });
});

test('job and worker limits constrain in-memory allocation', () => {
  const { submit, worker } = fixture({ maxJobs: 1, maxWorkers: 1 });
  submit(); worker('math');
  assert.throws(() => submit(), { status: 503 });
  assert.throws(() => worker('math'), { status: 503 });
});

test('successful results must have the expected numeric-only shape', () => {
  const { queue, worker, submit, claim } = fixture(); const w = worker('math');
  const job = submit(); const lease = claim(w);
  const report = { jobId: job.id, leaseToken: lease.leaseToken, ok: true };
  assert.throws(() => queue.complete(w.workerId, w.session, { ...report, result: { total: 3, extra: 'not allowed' } }), { status: 400 });
  assert.throws(() => queue.complete(w.workerId, w.session, { ...report, result: { total: 'not a number' } }), { status: 400 });
  assert.equal(queue.complete(w.workerId, w.session, { ...report, result: { total: 3 } }).state, 'succeeded');
});
