import { randomBytes } from 'node:crypto';
import { startDispatcher } from './server.mjs';
import { createMemoryDispatcher } from './memory-transport.mjs';
import { ApiClient, Worker } from './worker.mjs';

const token = randomBytes(32).toString('hex');
const useHttp = process.argv.includes('--http');
const dispatcher = useHttp ? await startDispatcher({ token }) : createMemoryDispatcher({ token });
const options = useHttp ? {} : { transport: dispatcher.transport };
try {
  const client = new ApiClient(dispatcher.url, token, options);
  const jobs = await Promise.all([
    client.request('/jobs', { kind: 'sum', payload: { values: [4, 6, 10] }, requestKey: 'demo-sum' }),
    client.request('/jobs', { kind: 'word-count', payload: { text: 'A small reproducible worker demo' }, requestKey: 'demo-text' }),
  ]);
  const math = new Worker(dispatcher.url, token, ['math'], options);
  const text = new Worker(dispatcher.url, token, ['text'], options);
  await Promise.all([math.step(), text.step()]);
  for (const item of jobs) {
    const { kind, state, attempts, result } = await client.request(`/jobs/${item.id}`);
    console.log(JSON.stringify({ kind, state, attempts, result }));
  }
  console.log('Scheduler:', JSON.stringify(await client.request('/health')));
} finally {
  await dispatcher.close();
}
