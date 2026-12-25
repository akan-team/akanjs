type BunSocket = new (url: string | URL, options: Bun.WebSocketOptions) => Bun.WebSocket;

//? With lib.dom loaded, `WebSocket` is the browser's type: no headers to dial with, no `pause()`, `terminate()` or error.
export const dialWebSocket = (url: string | URL, options: Bun.WebSocketOptions) =>
  new (WebSocket as unknown as BunSocket)(url, options);
