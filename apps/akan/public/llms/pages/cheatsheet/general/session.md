# Sessions

- Source: /cheatsheet/general/session
- Mirror: /llms/pages/cheatsheet/general/session.md
- Section: cheatsheet
- Category: General
- Priority: P2

## Headings

- Sessions (#overview)
- Keeping A Session Alive (#renew)
- Cookie-Only Sessions (#cookie-only)
- Callers Without A Cookie (#body-token)
- Revocation (#revoke)
- The Device List (#devices)
- Codes And Lockouts (#codes)

## Content

### Sessions

Signing in through `libs/shared` opens a session: a one-hour access token and a thirty-day refresh token. A browser holds both in HttpOnly cookies and never sees them. This page covers how long each lives, who gets a token in the answer's body, and how a session ends.

Words used on this page

Term

- access token: The signed JWT every call is judged by. It carries `self`, `me` and the id of the session it came from.

- refresh token: What a caller trades for the next access token. Each use rotates it, and the server stores only its hash.

- session: One sign-in on one device: a refresh token's whole line of rotations, under one id.

- server-rendered page: A page the app's own server rendered, which sends that server its cookies on every call.

Lifetimes

What

Lifetime

Where it is kept

- Access token of a browser — 1 hour — The HttpOnly cookie `__Host-jwt:<appName>`.

- Access token of a caller that keeps its own tokens — 7 days — The answer's body, then the caller's own storage.

- Refresh token — 30 days, rotated on every use — The HttpOnly cookie `__Host-userRefreshToken:<appName>`, or the body for such a caller.

- Refusal of a revoked session — 7 days (`RevokedSessions.deniedSeconds`) — The server's cache.

Outside local operation the cookies carry the `__Host-` prefix, so a sibling subdomain cannot plant a copy. An OAuth client's token has its own lifetime, `oauth.accessTokenSeconds`.

### Keeping A Session Alive

An hour is short, so something has to renew the token while a tab stays open. Mount `Auth.User` and `Auth.Admin` in the root layout: each renews its own identity, the user's `self` or the admin's `me`. An app created with `--libs true` has both already.

**apps/koyo/page/_layout.tsx**

```ts
import { Auth } from "@libs/shared/ui";
import { rootLayout } from "akanjs/client";

export default rootLayout().render(({ children }) => (
  <>
    {children}
    <Auth.User />
    <Auth.Admin />
  </>
));
```

They renew two minutes early.

The expiry is checked again every minute, and when the tab shows, the window takes focus or the network returns.

One refresh at a time.

Tabs of one browser take turns, since a refresh token used twice reads as theft.

An expired page load still renders signed in.

The server renews from the refresh cookie before it renders a page or an RSC navigation. An app's own `option.setSessionRefresh` replaces that hook.

A socket renews first too.

The server closes one whose token ended, and `fetch.ws` asks `onCredentialExpired` before it opens again. `Auth.TokenRefresh` answers it; a handler you set later takes its place and renews the session itself.

An app that mounts neither

calls `refreshSession(scope, refresh)` from `@libs/shared/webkit` itself. Otherwise its open tabs turn anonymous an hour after sign-in, until the next navigation.

### Cookie-Only Sessions

A script that can read a token can leak it. So `session.cookieOnly` is on by default: sign-in, SSO completion and refresh answer a server-rendered page with the cookies alone. The body still has its fields, with `jwt: ""` and no `refreshToken`.

Hand the answer to `setAuth`.

The empty `jwt` tells it the server holds the session. Read the caller with `getAccount()`, never out of the answer.

Your own sign-in endpoint passes the request.

`makeAccessTokenResponse(token, { req })` decides from the request who gets a body token. With no `req`, the body carries none.

Turn it off only for a page that needs the token.

With `cookieOnly: false` every caller gets its tokens in the body and the cookies as well. The one-hour and seven-day lifetimes stay as they are.

**apps/koyo/env/env.server.main.ts**

```ts
import type { ModulesOptions } from "../lib/option";
import { libEnv } from "./env.server.type";

export const env: ModulesOptions = {
  ...libEnv,
  session: { cookieOnly: false },
};
```

An endpoint of your own that answers with a session passes the request it is answering:

**apps/koyo/lib/_invite/invite.signal.ts**

```ts
import { Account, makeAccessTokenResponse } from "@libs/shared/srvkit";
import { endpoint, Public, Req } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";

export class InviteEndpoint extends endpoint(srv.invite, ({ mutation }) => ({
  signinWithInvite: mutation(cnst.util.AccessToken, { guards: [Public], mcp: false })
    .body("inviteCode", String)
    .with(Account)
    .with(Req)
    .exec(async function (inviteCode, account, req) {
      const token = await this.inviteService.signin(inviteCode, account);
      return makeAccessTokenResponse(token, { req }) as never;
    }),
})) {}
```

### Callers Without A Cookie

A native shell, a client-rendered app on another origin, a server and a test cannot keep this server's cookies. They ask for the tokens in the body with one header, `x-akan-session-tokens: body`, and keep them themselves. Nothing renews a refused token for them, so theirs lives seven days.

Caller

What sign-in and refresh answer

- A server-rendered page — Cookies only, one hour. It gets no body token whatever header it sends.

- A native shell, or a client-rendered app on another origin — Body tokens, seven days, and no session cookie. `fetch` sends the header for it.

- A server, a script or a test — The same, once it sends `x-akan-session-tokens: body` itself.

- Any caller that holds a session cookie — Cookies only: asking is not enough once a cookie session exists.

**apps/koyo/script/signin.ts**

```ts
import { sessionTokenContract } from "akanjs/common";

const response = await fetch("https://koyo.com/api/user/signinWithPassword", {
  method: "POST",
  headers: { "content-type": "application/json", ...sessionTokenContract.makeHeaders() },
  body: JSON.stringify({ accountId: "<account id>", password: "<password>" }),
});
const { jwt, refreshToken } = await response.json();
```

Keep the refresh token yourself.

Such a caller sends it back in the body of `refreshJwt`. A native app keeps it in `secretStorage`, the OS credential store.

Allow the header at the edge.

A proxy that answers CORS preflights from its own list must name `x-akan-session-tokens`, or a cross-origin sign-in fails before it reaches the app.

An agent is a different caller.

An MCP client gets its token from the OAuth flow, never from this header.

### Revocation

A signed token cannot be taken back, so ending a session means refusing what it already issued. Revoking marks the session, refuses its refresh token, and closes its sockets, in that order.

What happens

Sessions it ends

- Sign-out — The session that signed out.

- A password change, a restriction, or a role taken away — Every session of the account.

- A refresh token used again, more than 10 seconds after its rotation — Every browser session of the account, with `shared.error.refreshTokenReuseDetected`.

- A device signed out from the device list — That session, or every other one.

The access token dies with its session.

A token of a revoked session is refused for `RevokedSessions.deniedSeconds`, seven days: longer than any token of it can live.

Its sockets close on every server.

`WsCredentialRevocation.revoke` closes each socket whose credential names the session, with code 4401. The client renews and reconnects, and a revoked one is refused.

Other servers hear it over Redis.

The channel is `<key prefix>ws:revoke`. A Redis ACL that lists channels must allow it.

A cache outage fails apart.

When the revocation check cannot answer, a user's token is let through and an admin's is refused.

An app with a session model of its own closes sockets the same way: `WsCredentialRevocation.revoke({ sid: [sessionId] })` from `akanjs/server`, where each key is a claim of the socket's token.

When a person loses a right but keeps the session, as when they leave a team, call `WsCredentialRevocation.recheckRooms({ "self.id": [userId] })` after the write. The guards of the rooms they joined run again on every server, and only the refused rooms are dropped, which their client hears as `onRevoked`.

### The Device List

Every session remembers the device that opened it, so a user can see where they are signed in and sign a lost phone out. Each row carries:

- kind ("browser" | "native" | "cli" | "signinAs"): What signed in. `signinAs` is an admin acting as the user.

- userAgent (string): The browser's user agent, to 512 characters.

- network (string): The address prefix only: an IPv4 /24 or an IPv6 /48. The full address is never stored.

- createdAt (string): When the device signed in.

- lastUsedAt (string): When the session last refreshed. Unset until the first refresh.

**apps/koyo/lib/_device/device.service.ts**

```ts
import { serve } from "akanjs/service";

import type * as srv from "../srv";

export class DeviceService extends serve("device" as const, ({ service }) => ({
  userService: service<srv.shared.UserService>(),
})) {
  async list(userId: string) {
    return await this.userService.listSigninSessions(userId);
  }
  async signOut(userId: string, sessionId: string) {
    return await this.userService.revokeSigninSession(userId, sessionId);
  }
  async signOutOthers(userId: string, currentSessionId: string) {
    return await this.userService.revokeOtherSigninSessions(userId, currentSessionId);
  }
}
```

No endpoint ships for it.

Call the three user service methods from your own module, with `Person` on the guards so no agent signs a device out.

The current session is `account.selfSid`.

`revokeSigninSession` answers `false` for an id that is not a live session of that user.

Connected apps are not devices.

An OAuth client's grant is neither listed nor signed out here.

Push tokens follow the session.

Signing a device out drops the push tokens that session registered.

### Codes And Lockouts

A session is only as strong as the sign-in that opened it. Three rules guard that door, and none needs configuring:

A code is stored as an HMAC.

`SignCode` keys it from the JWT secret, so a copied cache gives no codes away. Changing the secret turns codes already sent into wrong ones.

One live code, five tries.

A phone code lives 3 minutes and an email code 10; a new request replaces the old one. An account takes 50 misses a day over all its codes, which `signup.codeLimits` changes along with how many are sent.

A password locks after ten misses.

Per account and caller address in 15 minutes, or fifty for the account from anywhere. Code and SSO sign-in stay open.

A deleted account keeps its row.

`leave: { purgeAfterDays: 30 }` in the server env deletes it, for earlier leavers too. Within the hour the row loses its secret fields and nickname, and the member's own profile pictures are deleted. Only a `File` field of another record keeps one, not an `ID` field or a text. After 30 days the row goes too.

A deleted account leaves a hash.

Its phone and address are remembered for the re-signup limit: a year, or `signup.leaveRecordDays` (`0` keeps none). `signup.leaveHashKey` keys the hash; without it the key follows the JWT secret.

Related pages

Authorization

The guards that judge the account a session carries.

Single Sign-On

Provider sign-in, the admin sign-in policy and the security signal hook.

OAuth For Agents

The token an agent holds, and how a connected app's grant is closed.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

