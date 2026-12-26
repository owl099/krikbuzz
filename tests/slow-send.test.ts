import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { WsHub } from '../src/server/ws/hub.js';
import { FakeSocket } from './fixtures/fake-socket.js';
import { ballMessage } from './fixtures/ball-message.js';

describe('WsHub: logging a slow send', () => {
  let warn: MockInstance;
  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => warn.mockRestore());

  async function connect(hub: WsHub, writeDelayMs = 0) {
    const socket = new FakeSocket();
    socket.writeDelayMs = writeDelayMs;
    await hub.handleConnection(socket as any, 'm1', undefined);
    return socket;
  }

  it('says nothing when every client is quick', async () => {
    const hub = new WsHub(async () => []);
    await connect(hub);
    await connect(hub, 20);
    await hub.broadcast('m1', ballMessage(1), performance.now());
    expect(warn).not.toHaveBeenCalled();
  });

  it('logs once over 200ms, naming the ball and how many clients were slow, without holding anyone up', async () => {
    const hub = new WsHub(async () => []);
    const quick = await connect(hub);
    const slow = await connect(hub, 260);

    const first = hub.broadcast('m1', ballMessage(1), performance.now());
    void hub.broadcast('m1', ballMessage(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(quick.receivedSeqs()).toEqual([1, 2]);
    expect(slow.receivedSeqs()).toEqual([1, 2]); // the second ball didn't wait for the first write

    await first;
    expect(warn).toHaveBeenCalledOnce();
    expect(warn.mock.calls[0]![0]).toMatch(/^\[slow-send\] match m1 seq 1: \d{3}ms from saved to sent, 1 of 2 clients over 200ms$/);
  });

  it('counts time already lost between saving and sending', async () => {
    const hub = new WsHub(async () => []);
    await connect(hub);
    await hub.broadcast('m1', ballMessage(1), performance.now() - 500);
    expect(warn.mock.calls[0]![0]).toContain('1 of 1 clients');
  });
});
