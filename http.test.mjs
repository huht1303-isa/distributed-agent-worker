import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createMemoryDispatcher } from './memory-transport.mjs';
import { ApiClient, Worker } from './worker.mjs';

async function withDispatcher(run) {
  const token = randomBytes(32).toString('hex');
  const dispatcher = createMemoryDispatcher({ token });
  try { await run(dispatcher, token); }
  finally { await dispatcher.close(); }
}

test('HTTP workers execute two capability-matched synthetic jobs', async () => {
  await withDispatcher(async (dispatcher, token) => {
    const api = new ApiClient(dispatcher.url, token, { transport: dispatcher.transport });
    const sum = await api.request('/jobs', { kind: 'sum', payload: { values: [2, 3, 7] } });
    const count = await api.request('/jobs', { kind: 'word-count', payload: { text: 'three short words' } });
    const math = new Worker(dispatcher.url, token, ['math'], { transport: dispatcher.transport });
    const text = new Worker(dispatcher.url, token, ['text'], { transport: dispatcher.transport });
    await Promise.all([math.step(), text.step()]);
    assert.deepEqual((await api.request(`/jobs/${sum.id}`)).result, { total: 12 });
    assert.deepEqual((await api.request(`/jobs/${count.id}`)).result, { words: 3 });
    assert.equal((await api.request('/health')).jobs.succeeded, 2);
  });
});

test('HTTP rejects invalid credentials and unsupported operations', async () => {
  await withDispatcher(async (dispatcher, token) => {
    const denied = await dispatcher.transport(`${dispatcher.url}/health`);
    assert.equal(denied.status, 401);
    const api = new ApiClient(dispatcher.url, token, { transport: dispatcher.transport });
    await assert.rejects(api.request('/jobs', { kind: 'shell', payload: { command: 'echo' } }), { status: 400 });
    await assert.rejects(api.request('/workers', { capabilities: ['unknown'] }), { status: 400 });
  });
});

test('HTTP rejects oversized and malformed bodies', async () => {
  await withDispatcher(async (dispatcher, token) => {
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    for (const [body, expected] of [['{', 400], [JSON.stringify({ text: 'x'.repeat(70000) }), 413]]) {
      const response = await dispatcher.transport(`${dispatcher.url}/jobs`, { method: 'POST', headers, body });
      assert.equal(response.status, expected);
    }
  });
});

test('client refuses non-loopback destinations', () => {
  assert.throws(() => new ApiClient('https://example.com', 'unused'));
  assert.throws(() => new ApiClient('http://127.0.0.1:8080/path', 'unused'));
});
