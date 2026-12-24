import type { FastifyInstance } from 'fastify';
import type { SimulatorHandle } from './simulator/runner.js';
import type { WsHub } from './ws/hub.js';

/**
 * Graceful shutdown, in order: stop the simulator (which itself waits for
 * any ball currently in flight to finish before releasing its advisory
 * lock — see runner.ts's `stop`), close every open WebSocket so clients
 * reconnect to whatever instance takes over, then close the HTTP server.
 * Deliberately does not call `process.exit` itself, so it stays testable;
 * the caller (index.ts's SIGTERM handler) does that once this resolves.
 */
export async function gracefulShutdown(opts: {
  simulator: SimulatorHandle;
  hub: WsHub;
  app: FastifyInstance;
}): Promise<void> {
  await opts.simulator.stop();
  opts.hub.closeAll();
  await opts.app.close();
}
