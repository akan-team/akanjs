export interface WsPipeData {
  upstream: WebSocket;
  pending: (string | ArrayBuffer)[];
  pendingBytes: number;
}

export class WsPipe {
  //? A frame sent before the upstream socket opens waits here; past this the client is flooding a connecting hop.
  static readonly #pendingLimitBytes = 1024 * 1024;
  static readonly #openTimeoutMs = 10_000;

  // Bun's `WebSocket.close()` throws on receive-only codes (1004-1006), so every unsendable code is relayed as 1001.
  static closeCode(code: number): number {
    if (code >= 3000 && code <= 4999) return code;
    if (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006) return code;
    return 1001;
  }

  static open(ws: Bun.ServerWebSocket<WsPipeData>) {
    const { upstream } = ws.data;
    const openTimer =
      upstream.readyState === WebSocket.CONNECTING
        ? setTimeout(() => {
            if (upstream.readyState === WebSocket.OPEN) return;
            upstream.close();
            ws.close(1013, "upstream websocket did not open");
          }, WsPipe.#openTimeoutMs)
        : null;
    upstream.addEventListener("open", () => {
      if (openTimer) clearTimeout(openTimer);
      for (const message of ws.data.pending.splice(0)) upstream.send(message);
      ws.data.pendingBytes = 0;
    });
    //? Read on while the client is behind and the replica never sees backpressure: its frames pile up on this hop.
    upstream.addEventListener("message", (event) => {
      const result = ws.send(event.data as string | ArrayBuffer);
      if (result === 0) upstream.close();
      else if (result === -1) (upstream as unknown as Bun.WebSocket).pause();
    });
    upstream.addEventListener("close", (event) => {
      if (openTimer) clearTimeout(openTimer);
      ws.close(WsPipe.closeCode(event.code), event.reason);
    });
    upstream.addEventListener("error", () => ws.close(1011, "upstream websocket error"));
  }

  static message(ws: Bun.ServerWebSocket<WsPipeData>, message: string | ArrayBuffer | Uint8Array) {
    const { upstream } = ws.data;
    const payload =
      typeof message === "string"
        ? message
        : message instanceof ArrayBuffer
          ? message
          : new Uint8Array(message).slice().buffer;
    if (upstream.readyState === WebSocket.OPEN) {
      upstream.send(payload);
      return;
    }
    const size = typeof payload === "string" ? Buffer.byteLength(payload) : payload.byteLength;
    if (ws.data.pendingBytes + size > WsPipe.#pendingLimitBytes) {
      ws.data.pending.length = 0;
      ws.close(1009, "too much data before the upstream opened");
      return;
    }
    ws.data.pending.push(payload as string | ArrayBuffer);
    ws.data.pendingBytes += size;
  }

  static drain(ws: Bun.ServerWebSocket<WsPipeData>) {
    (ws.data.upstream as unknown as Bun.WebSocket).resume();
  }

  static close(ws: Bun.ServerWebSocket<WsPipeData>, code: number, reason: string) {
    ws.data.upstream.close(WsPipe.closeCode(code), reason);
  }
}
