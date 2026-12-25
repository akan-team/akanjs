---
"akanjs": patch
"@akanjs/code": patch
"@akanjs/devkit": patch
---

Connections over MCP, in both directions: clients that call `/mcp`, and other servers a run calls through `remotes`. And
the pictures of a conversation, wherever they come from.

People connected from Claude and other clients:

- They stay connected while the client's metadata document cannot be read. One failed read answered `401 invalid_client`
  to everybody who refreshed then. Their grants now go on with the copy last read, for up to 30 days. A new sign-in is
  asked to try again, and a client the server has no copy of gets 503, which leaves it its tokens. A document that was
  changed or taken down still counts from the moment it can be read.
- A client that names its `grant_types` and leaves `refresh_token` out, when it registers or in its document, gets an
  access token alone. One that names none is registered for both grants and refreshes as before, and so does every client
  registered before this version.

`/mcp`:

- A client that hangs up gives its place back. Eight calls that never ended shut their caller out until the server
  restarted. The handlers run on, and one caller may have four times `rateLimit.concurrent` of them running (32 unless
  set); one that never ends stops counting after five minutes.
- `2026-07-28` answers carry the cache hints the revision requires on `resources/read` and every list.
- With `search` set, `/mcp` offers `2025-11-25` and `2025-06-18` alone, as `2026-07-28` forbids a listing that grows with
  each `findTools`. `modern: true` offers it anyway, with a listing that stays as it is.

Other servers (`remotes`):

- A server that has forgotten this app can be connected again. Its registration was reused for up to 60 days.
- A call may take two minutes instead of 30 seconds; `remote.callTimeoutMs` changes it. A write that got no answer tells
  the model that it may have been made.
- A run gets a remote's `structuredContent` and up to four pictures, where it got the text alone. The `result` of such a
  call can now be an object: code of yours that reads a remote's result as a string checks for that. A picture goes
  under the type its bytes have; bytes of no picture are "[image not shown]" in the text.
- A sign-in answer without `iss` is refused when the server's metadata promises one, here and in `akan code`.

The in-page agent and runs:

- A picture that a person attaches, or that a tool returns, goes to the model under the type its bytes have, not the one
  its file name gave it. A provider refuses a JPEG called `photo.png`, and with it every later turn of the conversation.

An app that keeps its own copy of the libraries takes over, in `libs/shared`: `lib/_oauth/oauth.service.ts`,
`lib/_remote/remote.service.ts`, `srvkit/oauthClientRecord.ts`, `srvkit/remoteServer.ts`, and the constant and dictionary
of `oauthClient`, `remoteAuthorization` and `remoteGrant` under `lib/__scalar`. Stored connections, registrations and
sign-ins under way are read as they are.

API-compatible: everything new is an addition or an optional field: `OAuthClientIdMetadata.read`,
`McpOAuthClient.isAnswerOf`, `RemoteFetchOptions.callTimeoutMs`, `RemoteRequest.timeoutMs`, `RemoteErrorData`, `sendsIss`.
