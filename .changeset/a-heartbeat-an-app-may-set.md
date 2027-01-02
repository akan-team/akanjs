---
"akanjs": patch
---

A page that cannot wait, such as a chat, may say how soon its WebSocket counts as silent: `fetch.ws.configure({ heartbeat: { everyMs: 10_000, silenceMs: 15_000 } })` notices a line that died without closing within about 25 seconds, where it takes up to 70 otherwise. It holds while the page is on screen, may be set or taken back (`heartbeat: undefined`) on an open socket, and `fetch.configureWs` sets it for the sockets of other origins too. Without it nothing changes.

It costs one question to the server every `everyMs` for each page on screen, and one more socket when an answer stays out for `silenceMs`. The old socket is given up only if the app answers on that new one, so a server that stands still keeps its sockets. Each socket replaced this way doubles the wait for the next, up to today's 45 seconds, until one has stood for two minutes. Neither number goes below 5 seconds, and `silenceMs` is never shorter than `everyMs`.

API-compatible: `WsClientOptions` gains the optional `heartbeat`, and `WsHeartbeatOptions` is new.
