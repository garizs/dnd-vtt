import Fastify, { type FastifyInstance } from 'fastify';
import { SCHEMA_VERSION } from '@vtt/shared';

/**
 * Authoritative game server (ТЗ, раздел 9). Stage 0 has only a health check;
 * commands, role projections and the WebSocket channel come in stage 1.
 */
export function createApp(): FastifyInstance {
  const app = Fastify({ logger: false });
  app.get('/api/health', async () => ({ ok: true, schema: SCHEMA_VERSION }));
  return app;
}
