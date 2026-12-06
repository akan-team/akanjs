---
"akanjs": minor
"@akanjs/devkit": minor
---

feat(akanjs): a native CSR app switches to another server at run time

One store build can now call a server chosen while it runs: a customer's own subdomain, say, after the user picks
an organization. The servers it may switch to are listed per environment on the native target, and the list is
written into the page, so an over-the-air update can change it without a new store build.

```ts
// akan.config.ts
native: { targets: { office: { allowedServerOrigins: { main: ["https://*.example.com"] } } } }
```

```ts
import { setServerOrigin } from "akanjs/client";

await setServerOrigin("https://acme.example.com", { persist: true });
await setServerOrigin(null); // back to the server the build calls
```

- `fetch`, the socket, `getEnv()`, `getServerOrigin()` and `resolveServerUrl()` follow the switch. Crash reports
  still go to the server the build calls.
- Each server keeps its own token: the one `setAuth` stored for the next server comes back, and the last server's
  is never sent to the next. The build's own server keeps the key it always had, so nobody is signed out by the
  update. `getStoredAuthToken(origin?)` and `clearStoredAuthToken(origin?)` name a server; `serverKeyOf(key)` keys
  an app's own per-server secrets the same way.
- Requests still out to the last server are abandoned, and its rooms and queued socket messages are dropped. Listen
  for the `akan:origin` window event to load the next server's data and subscribe again.
- An origin the target does not list, a plain-http one, a URL with a path, an SSR page and a page under a host's
  mount are refused with `serverOriginRefused`, and nothing changes. A wildcard stands for exactly one label.
- `persist` starts the next launch on that server while the page still lists it.
- `HttpClient.abort(reason)` abandons every request a client has out; `WsClient.retarget(url)` moves a socket.
- libs/shared keeps a refresh token per server and drops an answer from a server the app has switched away from.

Upgrade: no step is needed. `FetchClient`'s `origin`, `http` and `ws` are getters now, and `WsClient.url` can change.
