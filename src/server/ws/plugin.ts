import type { FastifyInstance } from 'fastify';
import websocketPlugin from '@fastify/websocket';
import type { WsHub } from './hub.js';

interface WsQuery {
  matchId?: string;
  since?: string;
}

export async function registerWs(app: FastifyInstance, hub: WsHub) {
  await app.register(websocketPlugin);

  app.get<{ Querystring: WsQuery }>('/ws', { websocket: true }, (socket, request) => {
    const matchId = request.query.matchId;
    if (!matchId) {
      socket.close(1008, 'matchId is required');
      return;
    }

    const sinceRaw = request.query.since;
    let since: number | undefined;
    if (sinceRaw !== undefined) {
      const parsed = Number(sinceRaw);
      if (!Number.isFinite(parsed) || parsed < 0) {
        socket.close(1008, 'since must be a non-negative number');
        return;
      }
      since = parsed;
    }

    hub.handleConnection(socket, matchId, since).catch((err) => {
      // The hub has already closed this socket. Without this handler, one
      // failed replay (e.g. a database blip) would crash the whole process.
      // eslint-disable-next-line no-console
      console.error('[ws] first replay failed', err);
    });
  });
}
