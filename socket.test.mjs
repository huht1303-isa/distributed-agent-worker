import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { startDispatcher } from './server.mjs';
import { ApiClient, Worker } from './worker.mjs';

// Optional test: requires permission to create a real loopback listening socket.
test('real HTTP dispatcher and independent worker client', async () => {
  const token = randomBytes(32).toString('hex');
  const dispatcher = await startDispatcher({ token });
  try {
    const api = new ApiClient(dispatcher.url, token);
    const job = await api.request('/jobs', { kind: 'sum', payload: { values: [7, 13] } });
    const worker = new Worker(dispatcher.url, token, ['math']);
    await worker.step();
    assert.deepEqual((await api.request(`/jobs/${job.id}`)).result, { total: 20 });
    assert.equal((await fetch(`${dispatcher.url}/health`)).status, 401);
  } finally { await dispatcher.close(); }
});
