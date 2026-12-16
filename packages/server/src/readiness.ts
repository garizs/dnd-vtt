import { randomBytes } from 'node:crypto';
import { statfsSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Campaign } from './locations.ts';

type Room = { db: DatabaseSync; campaign: Campaign };

export function assetsReady({ db, campaign }: Room) {
  const images = db.prepare('SELECT length(data) AS size FROM images WHERE hash=?');
  const maps = db.prepare('SELECT length(source) AS size FROM map_sources WHERE id=?');
  const problems = new Set<string>();
  let count = 0;
  const seen = new Set<string>();
  function image(id: string | null, label: string, map = false) {
    if (!id || seen.has(id)) return;
    count++;
    if (!(map ? maps : images).get(id)?.size) problems.add(label);
    else seen.add(id);
  }
  if (campaign.presentation) image(campaign.presentation.image, 'Текущая раздатка');
  for (const scene of campaign.scenes) {
    image(scene.map, 'Фон · ' + scene.name);
    if (scene.asset) image(scene.asset, 'Карта · ' + scene.name, true);
    for (const token of scene.tokens) image(token.portrait, 'Портрет · ' + token.name);
  }
  let freeMiB: number | null = null;
  const path = db.location();
  if (path) {
    const { bavail, bsize } = statfsSync(path);
    freeMiB = Math.floor(bavail * bsize / 1048576);
  }
  return { freeMiB, files: count, problems: [...problems] };
}

// A disposable device probe is independent of both room codes and seats. It
// never learns whether a game exists, its assets, or who else is connected.
export function registerReadiness(app: FastifyInstance, state: () => Room, key: string) {
  const path = '/api/table/readiness';
  const probes = new Map<string, { expires: number; page: boolean; socket: boolean }>();
  const access = async (req: FastifyRequest, reply: FastifyReply) => {
    reply.header('Cache-Control', 'no-store');
    if (req.headers.authorization !== 'Bearer ' + key) return reply.code(403).send();
  };
  app.post(path, { onRequest: access }, async () => {
    for (const [id, p] of probes) if (Date.now() >= p.expires) probes.delete(id);
    const id = randomBytes(16).toString('hex');
    const expires = Date.now() + 120000;
    probes.set(id, { expires, page: false, socket: false });
    return { ...assetsReady(state()), id };
  });
  type Params = { Params: { id: string } };
  function probe(id: string) {
    const p = probes.get(id);
    return p && Date.now() < p.expires ? p : undefined;
  }
  app.get<Params>(path + '/:id', { onRequest: access }, async (req, reply) => {
    const p = probe(req.params.id);
    if (!p) return reply.code(404).send();
    return { page: p.page, socket: p.socket };
  });
  app.get<Params>('/check/:id', async (req, reply) => {
    reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
    const p = probe(req.params.id);
    if (!p) return reply.code(404).send();
    p.page = true;
    return reply.type('text/html').send(`<!doctype html><html lang="ru"><meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <title>Связь со столом</title><body style="background:#162321;color:#f9eddd;font:18px/1.55 system-ui;padding:8vw">
      <h1>Стол доступен</h1><p id="status">Страница открылась. Проверяем связь для игры…</p>
      <script>
        const label = document.getElementById('status');
        const s = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + location.pathname + '/socket');
        s.onmessage = () => { label.textContent = 'Связь работает. Вернитесь к мастеру за приглашением в игру.'; s.close(); };
        s.onerror = () => { label.textContent = 'Страница открывается, но связь для игры не установлена. Сообщите мастеру.'; };
      </script></body></html>`);
  });
  app.get<Params>('/check/:id/socket', { websocket: true }, (socket, req) => {
    const p = probe(req.params.id);
    if (p?.page) {
      p.socket = true;
      socket.send('ok');
    }
    socket.close();
  });
}
