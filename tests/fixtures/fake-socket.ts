type Handler = (...args: unknown[]) => void;

/** Minimal stand-in for a `ws` WebSocket — just enough for WsHub. */
export class FakeSocket {
  readonly OPEN = 1;
  readonly CLOSED = 3;
  readyState = 1;
  received: string[] = [];
  closeCalls: { code?: number; reason?: string }[] = [];
  private handlers = new Map<string, Handler[]>();

  send(data: string) {
    this.received.push(data);
  }

  close(code?: number, reason?: string) {
    this.closeCalls.push({ code, reason });
    this.readyState = this.CLOSED;
    this.emit('close');
  }

  on(event: string, handler: Handler) {
    const list = this.handlers.get(event) ?? [];
    list.push(handler);
    this.handlers.set(event, list);
  }

  emit(event: string, ...args: unknown[]) {
    for (const handler of this.handlers.get(event) ?? []) handler(...args);
  }

  receivedSeqs(): number[] {
    return this.received.map((raw) => JSON.parse(raw).seq);
  }
}
