# oauth Service Abstract

Issues, from the same process that serves `/mcp`, the OAuth 2.1 tokens that MCP endpoint accepts: authorization-server
metadata, authorization with PKCE and a consent page, client registration, token exchange and refresh.

## Rules

- Every access token is signed with the app's own secret and names the MCP endpoint (or one of `oauth.extraResourcePaths`, such as a hosted app's `/apps/<name>/mcp`) as `aud`, so `AccountMiddleware`
  accepts it unchanged and `McpAuth` (or the host's admission check) verifies it. When `oauth.resolveIssuer` is set for
  multi-tenant hosts, metadata, authorization, and minted tokens bind to the verified tenant origin and carry the
  granted `resource` across refresh rotations, and that host's own `/mcp` names itself as the resource: a token granted
  there is a 401 on another host's `/mcp`, one for the configured `oauth.resource` passes on every host, and a host
  `resolveIssuer` answers `null` for names the configured one. Guards stay the only authorization decision; no scope narrows what the
  token may do.
- A session granted for `oauth.resource` keeps no name of it, so an app connected before the option changed refreshes for the
  new one. A session for any other resource keeps to that one, also after it left the options.
- An authorization request lives ten minutes, binds to the first signed-in account that opens it, and is decided once.
  A code lives sixty seconds and is consumed on first exchange, whether or not that exchange succeeds.
- PKCE `S256` is the only method. A redirect URI must be registered and match exactly, except that a loopback address
  may vary its port; a private-use scheme is accepted only when configuration names it. The token request repeats the
  authorization request's `redirect_uri` byte for byte, and may leave it out only when the authorization request did.
- The subject is the session's user (`self`). A session holding only the admin console identity (`me`) may grant only
  when `oauth.allowAdminSubject` is on (off by default): otherwise authorize sends it to sign in, the consent
  endpoints answer `oauth.error.adminSubjectNotAllowed` (403), and an admin grant issued earlier stops at its next
  refresh.
- With `oauth.consentSpansTeams` on (off by default), the consent page adds, for a grant on the primary resource or
  one of its shelves, that the connection acts as the person in every team they belong to; a grant on an
  `extraResourcePaths` resource does not show it.
- Refresh tokens rotate on use through `refreshSession`; a token reused within thirty seconds of its rotation is answered with
  a rotation of its own (a client that holds it twice is not a thief), one reused later revokes that grant's lineage only — never
  the account's other sessions. A refresh presented by a client other than the one it was issued to is refused before any
  rotation, so it cannot spend the legitimate client's token. The first-party refresh endpoints (`refreshJwt`,
  `refreshAdminJwt`, a CLI's `refreshAuthToken`) answer a token this server issued as an unknown one, spending and
  revoking nothing: traded there it would come back without `aud` / `client_id`, and `Person` would admit the model.
- `invalid_grant` tells a client to throw its tokens away, so `/oauth/token` answers it only when the account may hold no
  grant or the token itself is refused. Anything else that fails (a database or cache away) is 503
  `temporarily_unavailable`; the account is read before a code is spent or a token rotated, so the same one works again.
- Registration is open (RFC 7591) and rate-limited per address (10 a minute, 20 an hour); a client may register as public or with a secret.
  A registration is kept for 90 days after the last token issued or refreshed under it, so one in use never ends. A `client_id` that is an HTTPS URL is
  read as a Client ID Metadata Document — resolved first and refused when it points into a private range, never fetched
  from the server's own network — unless configuration turns the feature off.
- A document is read again once its own cache lifetime is over (a minute to a day). When it cannot be read (no answer, or
  an error status other than 404 and 410), a grant that exists goes on with the copy last read, for as long as a refresh
  token lives; without one the answer is 503. A new sign-in never rests on the copy. The next document read replaces it,
  and an answer that is no acceptable document removes it. A failed read is remembered for thirty seconds.
- A client whose `grant_types` leave `refresh_token` out gets no refresh token. One that names no `grant_types`, when it
  registers or in its document, is registered for both grants, as clients in use refresh without naming it. An entry an
  earlier version kept does not tell the two apart (`grantsKnown`) and gets one.
- `/oauth/token` and `/oauth/revoke` count no address for a token its client holds: a hosted client refreshes for all its
  people from one. A token nobody holds, or another client's, counts on the address (120 a minute), and a held one on
  itself (10 a minute), which ends trying client secrets with it. Past either the answer is 429 `too_many_requests`.
- A grant is revoked as a whole (RFC 7009 `/oauth/revoke` by the client, or the account's owner disconnecting it): its
  refresh lineage is closed and the lineage id is denylisted for `RevokedSessions.deniedSeconds`, which is how a
  stateless token dies early. A denylist entry's expiry only grows: a later, shorter mark never ends a longer one.
  When the denylist cannot answer, a user's token lives and an admin's (`me`) is refused, with a warning each time. Revocation answers 200 whether or not the token was live, so it cannot be used to probe tokens.
- A token this server minted names its client and the MCP resource; a browser session names neither. That difference is
  what `isAgentCall` / `Person` read to keep an act a person may take from being taken on a model's say-so. Off `/mcp`, a
  token of a client this server registers (dynamic, metadata-document or configured) is refused 403
  `shared.error.agentTokenNotAllowed` at an `mcp: false` or `mcp: "agent"` endpoint (a slice's per-verb value included), at every `pubsub` and `message` (`/mcp` publishes
  none), or one the app names in `offShelfEndpoints` (the
  same list it hands `setMcp({ excludeEndpoints })`, which the server keeps private), unless a `Person`-style guard
  already refuses it; a token an app mints for its own client (a runner) is left to that app's policy.
- Approving, denying, viewing a consent request and disconnecting an app take `Person`: an agent's own token can never
  grant itself, or another client, access.
- None of these endpoints is published to MCP: they are the protocol and the account's own controls, not tools.

authorize -> pending -> approved | denied -> code -> token -> refresh -> revoked
