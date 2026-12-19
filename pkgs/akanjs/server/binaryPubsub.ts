import { Logger } from "akanjs/common";

// Bun's `Server.publish`: -1 once a subscriber is behind (the frame is still queued), 0 with none; drain is per socket.
export class BinaryPubsub {
  readonly #logger = new Logger("BinaryPubsub");
  readonly #behind = new Map<string, Uint8Array | null>();
  #servers: Bun.Server<unknown>[] = [];
  #coalescedCount = 0;

  get coalescedCount() {
    return this.#coalescedCount;
  }

  setServers(...servers: (Bun.Server<never> | null)[]) {
    this.#servers = servers.filter((server): server is Bun.Server<never> => !!server) as Bun.Server<unknown>[];
  }

  publish(roomId: string, frame: Uint8Array, { coalesce = false }: { coalesce?: boolean } = {}) {
    if (!coalesce) {
      this.#send(roomId, frame);
      return;
    }
    if (this.#behind.has(roomId)) {
      if (this.#behind.get(roomId)) this.#coalescedCount += 1;
      this.#behind.set(roomId, frame);
      return;
    }
    if (this.#send(roomId, frame)) this.#behind.set(roomId, null);
  }

  flush() {
    if (!this.#behind.size) return;
    for (const [roomId, frame] of [...this.#behind]) {
      this.#behind.delete(roomId);
      if (frame && this.#send(roomId, frame)) this.#behind.set(roomId, null);
    }
  }

  clear() {
    this.#behind.clear();
  }

  #send(roomId: string, frame: Uint8Array): boolean {
    let backpressured = false;
    for (const server of this.#servers) {
      try {
        if (server.publish(roomId, frame) === -1) backpressured = true;
      } catch (error) {
        this.#logger.warn(`Binary publish failed for ${roomId}: ${error instanceof Error ? error.message : error}`);
      }
    }
    return backpressured;
  }
}
