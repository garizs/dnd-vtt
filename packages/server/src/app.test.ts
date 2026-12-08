import { expect, it } from 'vitest';
import { SCHEMA_VERSION } from '@vtt/shared';
import { createApp } from './app.ts';

it('health check answers', async () => {
  const app = createApp();
  const res = await app.inject({ method: 'GET', url: '/api/health' });
  expect(res.statusCode).toBe(200);
  expect(res.json()).toEqual({ ok: true, schema: SCHEMA_VERSION });
  await app.close();
});
