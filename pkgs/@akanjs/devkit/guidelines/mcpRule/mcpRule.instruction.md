# Akan MCP Exposure Guideline

## Purpose
Use this when writing a `*.signal.ts`, configuring `option.setMcp(...)`, debugging a tool an agent cannot see, or
opening an app's service to agents end to end — the rollout checklist and the exposure design rules are at the end.
The always-loaded convention set carries the short version; this is the full contract.

## Exposure Rule

Every signal is served to AI agents as an MCP server on `POST /mcp`. **`/mcp` is mounted by default and exposure
follows an endpoint's guards — there is no per-endpoint opt-in, and nothing to write in a signal file.** An endpoint
that declares a real guard is published; one that declares none is refused, and so is a mutation whose only guard is
`Public`. `AKAN_MCP=false` takes the whole surface off, and an edge server (`AKAN_PUBLIC_OPERATION_MODE=edge`) starts
with it off — `AKAN_MCP=true` or `setMcp(true)` puts it back. The reasoning is that the guards are already the
authorization decision and `filterForAccount` re-reads them per caller on every listing, so a second per-endpoint
switch says nothing the guards do not — while guaranteeing that every endpoint added later is invisible to agents
until somebody remembers it.

## Keeping An Endpoint Off The Shelf — `mcp: false`

Guards answer "may an agent call this". They do not answer "does this belong on a shelf", and those are different
questions: a step of a UI-driven state machine (`requestPhoneCodeForSignin`, `setPasswordInPrepareUser`) is
perfectly guarded, perfectly callable, and a model would only ever call it by mistake. **`mcp: false` is that
second answer, and it is an opt-*out*: everything still publishes by default, so an endpoint added later is
visible without anyone remembering it.**

```ts
requestPhoneCodeForSignin: mutation(Boolean, { guards: [Every], mcp: false }),
inTodo: init({ guards: [SignedIn], mcp: false }), // the slice's list and insight together
```

```ts
export class FileSlice extends slice(
  srv.file,
  { guards: { root: Admin, get: SignedIn, cru: SignedIn }, mcp: { cru: false } }, // reads yes, generated writes no
  () => ({}),
) {}
```

- **It is curation, not authorization.** HTTP serves the endpoint exactly as before and the guards are still the
  only thing deciding who may call it. Never write `mcp: false` where you meant a guard. To take generated CRUD off
  HTTP too, write `guards: { cru: false }`.
- **The `mcp` map on `slice()` mirrors the `guards` map above it** — same keys (`root`, `get`, `cru`, `create`,
  `update`, `remove`), same fallbacks (`create`/`update`/`remove` inherit `cru`), and the same scope: it narrows
  the root slice and the generated CRUD, and never reaches a named slice or a custom endpoint. Those declare
  their own `mcp` beside their own `guards`. The bare `mcp: false` is every key at once, still within that scope.
- **An app's slice replaces a lib's whole**, on the server and in the client: its own `guards` (a `None` verb is
  denied everywhere) and its own `mcp` map, or, when it writes none, every verb the lib's slice took off stays off.
  To keep a mounted lib's tools off without its slice, use `setMcp({ excludeSignals, excludeEndpoints })` (below).
- **A view keeps reaching it.** To a host that renders MCP Apps views, an endpoint refused for `mcp: false` alone
  is published with `visibility: ["app"]`: an app's view may call it, the model is never shown it (below). Every
  other refusal still holds there.
- **`mcp: "agent"` keeps it off `/mcp` and on the in-process agent.** It goes wherever `mcp: false` goes, a slice
  map key included. `/mcp` neither lists nor runs it and `listingCost` leaves it out, while `AgentToolsRole` and
  `agentService.loop` list it under the same guards and exclusions. Use it when the listing's size, not the step,
  keeps an entry off. A lib's slice and the app's keep the narrowest: `false`, then `"agent"`, then listed. Code
  that reads `signalOption.mcp` to tell whether an entry is listed tests `(mcp ?? true) === true`, never
  `mcp !== false`.
- **`mcp: true` is the default and is a no-op**; write it only to say out loud that an entry is deliberately on
  the shelf. It does not override a shape refusal (an `Any` return stays refused) and it cannot publish something
  the guard rules keep out.
- **Reach for it by cost, not by taste.** Every entry inlines the schema of every model it mentions, so a plain
  21-field model with one named slice costs 12.6KB across its eight entries. `mcp: { cru: false }` on that model
  takes it to 4.7KB — the write entries carry both the input *and* the full model, and are 63% of it. Those figures
  are for `outputSchema: "full"`; the default names nested models instead of inlining them (below). Measured on a
  fully open 347-tool catalogue: 1194KB before, 532KB under the default, 194KB under `"none"`, and 1046KB even under
  `"full"` — the id and nullable savings apply in every mode — before any endpoint was curated.

## Configuration
Settings live in the app's `lib/option.ts` — `option.setMcp({ … })`, taking `enabled`, `readOnly`, `path`,
`version`, `instructions`, `allowedOrigins`, `pageSize`, `language`, `legacyTextBlock`, `outputSchema`, `rateLimit`,
`promptBudget`, `apps`, `modern`, `auth`, `shelves`, `search`, `structuredContent`, and `excludeSignals` /
`excludeEndpoints` (curation like `mcp: false`, added up across libs, an unmatched name warned at boot) — or
`setMcp((env) => …)` for settings derived from the server env.
**Not `main.ts`**: the gateway
there only spawns children, and `option.ts` is the app-authored file `server.ts` already hands to the process that
mounts `/mcp`. Every lib's option is read in mount order with the app's last, so an app tightens what a library
declared without restating it. Each field but the two lists, `shelves`, `search` and `structuredContent` also has an env spelling (`AKAN_MCP`, `AKAN_MCP_READONLY`,
`AKAN_MCP_PATH`, `AKAN_MCP_VERSION`, `AKAN_MCP_INSTRUCTIONS`, `AKAN_MCP_ALLOWED_ORIGINS`, `AKAN_MCP_PAGE_SIZE`,
`AKAN_MCP_LANGUAGE`, `AKAN_MCP_LEGACY_TEXT`, `AKAN_MCP_OUTPUT_SCHEMA`, `AKAN_MCP_RATE_LIMIT`, `AKAN_MCP_CONCURRENT`,
`AKAN_MCP_PROMPT_BUDGET`, `AKAN_MCP_APPS`, `AKAN_MCP_MODERN`, `AKAN_MCP_AUTH_SERVERS`, `AKAN_MCP_SCOPES`, `AKAN_MCP_RESOURCE`) for a deployment that configures what the source does
not, which the option overrides.
The two booleans answer to `AKAN_PUBLIC_MCP` / `AKAN_PUBLIC_MCP_READONLY` too, the same pairing `AKAN_OPENAPI`
has, and a value written in code wins over the env of the same name — an explicit `undefined` is not a value.
`AKAN_MCP_PATH` is normalized to a leading `/`, because the route key and the OAuth metadata path are both built by
concatenation.

## Declaring Endpoints
```typescript
// apps/<app>/lib/option.ts
export const option = new AkanOption<ModulesOptions>().setMcp({
  instructions: "Domain tools for this app. Start from taskInTodo.",
  language: "en",
});
```

```typescript
// <model>.signal.ts — every one of these is an MCP tool, with no `mcp:` option anywhere
export class TaskSlice extends slice(
  srv.task,
  { guards: { root: Admin, get: SignedIn, cru: SignedIn } },
  (init) => ({
    // its own guards: the map above reaches base CRUD and the root slice, never a named slice — so a named slice
    // that names none is refused rather than published, which is the one shape to watch for.
    inTodo: init({ guards: [SignedIn] }).exec(function () {
      return this.taskService.queryByStatuses(["todo"]);
    }),
  }),
) {}

export class TaskEndpoint extends endpoint(srv.task, ({ mutation }) => ({
  startTask: mutation(cnst.Task, { guards: [SignedIn] })
    .param("taskId", ID)
    .exec(async function (taskId) {
      return await this.taskService.startTask(taskId);
    }),
})) {}
```

```tsx
// page/task/[taskId]/_index.tsx — the screen, published to agents as the prompt `reviewTask`
export default page()
  .param("taskId", ID, { desc: "The task to review." })
  .prompt("reviewTask", "Review this task and suggest next steps.")
  .render(({ taskId }) => {
    const { taskView } = fetch.viewTask(taskId);
    return <Task.Zone.View view={taskView} />;
  });
```

## Refusals And Wire Behaviour
- **`mcp: false` is read first**, because it is the one answer nobody had to derive — somebody stated it. Its
  reason says "HTTP still serves it", because that is the sentence that stops the next reader treating it as a lock.
- **The refusals are fail-closed**: **an endpoint that declares no `guards` at all** (nobody decided who may reach
  it), **a mutation with no real `guards`** (`[Public]` is having none, spelled out — it answers true
  unconditionally), `pubsub` and `message` (their internal args read a socket an MCP request does not have), an
  `Any` or `Upload` return, a file upload, **an argument typed `Any` that must be filled**, and the generated
  **`light<Model>` read** — it returns the same document as `<Model>` under the same guards, in a shape trimmed
  for a page's payload, so publishing both put two entries per model in a listing an agent pays for every turn
  and gave it nothing but the word "light" to choose between them.
- **The boot log sizes the catalogue and says which signals it went to** — `MCP catalogue: tools=48 … · listing
  214KB` and `MCP catalogue cost: user 27/71KB · file 6/22KB · …`, heaviest first. Read it before narrowing
  anything: the number is nobody's intuition, because MCP has no shared component section and forbids a `$ref`
  across entries, so **every entry inlines the full schema of every model it mentions** and a listing is re-sent
  whole to every agent that connects, before its first turn. Past 100KB it says so as a `warn`.
- **Every refusal is named in the boot log**: one `warn` per endpoint plus a `MCP catalogue: tools=…
  resourceTemplates=…` count, and a `MCP page prompts: N (…)` line once the RSC worker has listed the pages. Read that line first when a tool you expected is missing — and it is the *only* place the answer exists,
  because there is no absent opt-in to notice. The API explorer badges the same rule per endpoint (`MCP` /
  `MCP refused`), from the same shared implementation the catalogue runs.
- **An `Any` argument is left out of the published schema** rather than described as `{}` — it tells a model
  nothing — and a value sent for one is refused by name, so the endpoint reads it as omitted. That is what happens
  to the root list's raw `query` descriptor: read as sent, it would be an arbitrary filter over every model you
  publish. Declare a named filter slice when an agent should narrow a list.
- **A list's `sort` publishes the model's sort keys as its `enum`**, and its description pairs each key with its
  `.sort()` dictionary text, so that text is what a model picks an order by.
- **A nullable model return publishes no `outputSchema`**, and its empty answer ships as the text `null` with no
  `structuredContent`. That field is an object by definition, so `null` cannot ride in it any more than an array
  can — a list is wrapped as `{ items: … }` for the same reason — and a declared schema obliges every result to
  match it, so a client SDK throws on the first call that finds nothing. A nullable *list* keeps its schema, and a
  scalar return has no structured half at all: it ships as the value itself, not as JSON.
- **An `outputSchema` names no `hidden`, `secret`, or `visual` field.** Every response has the first two stripped,
  so publishing them promises a property no answer can carry — and on a model like `user` the names are the leak.
  Your *input* schema keeps all three: they are legal to send, and the same model describes a request body. It also
  lists an enum's values, where an `outputSchema` only describes them: a stored row may hold a value taken out since.
- **A `field.visual` is stripped from every MCP result.** It is the marker for a field the page renders and no
  question is answered from — a blur placeholder, a rendered HTML body — and it is cost rather than secrecy, so
  nothing is refused over one. The strip happens in the MCP dispatcher rather than in `resolveReturn`, which every
  ordinary HTTP response also passes through: the whole point is that a browser still receives it. That is also why
  the readable schema drops it — a non-optional visual field would otherwise be listed `required` and a validating
  client would refuse a result that correctly omits it.
- **A structured result ships twice by default**, once as `structuredContent` and once as the same JSON in the text
  block, which is what the spec asks of a server for clients predating the structured field. It is also a flat
  doubling of what every model-returning tool costs a model. `option.setMcp({ legacyTextBlock: false })` — or
  `AKAN_MCP_LEGACY_TEXT=false` — leaves a one-line pointer in the text block instead, for a deployment whose
  clients read the structured half. A scalar return is unaffected: it has no structured half to point at, so it
  ships as the value itself either way. `resources/read` is unaffected too: `ReadResourceResult` has no
  `structuredContent`, so a resource's text is its only channel and always carries the serialized value.
  `structuredContent: "declared"` ships `structuredContent` only for a tool that publishes an `outputSchema` (and
  to an MCP Apps view); with `outputSchema: "none"` every result is then text alone.
- **A picture is an `ImageResult` return, and the one result a model sees rather than reads.**
  `query(ImageResult, { guards: [...] })` (or `[ImageResult]`) returns `{ data, mimeType, caption? }`: `data` is
  padded standard base64 with no `data:` prefix, `mimeType` one of `image/png`, `image/jpeg`, `image/webp`,
  `image/gif` — the types the Anthropic and OpenAI models take. `tools/call` answers the caption as a text block and
  the picture as an image block, one pair per picture, and publishes no `outputSchema` and no `structuredContent`:
  either would repeat the base64, a few hundred KB, as text the model pays for and cannot see. A value that breaks
  the shape is not sent — the dispatcher logs what an `ImageResult` needs and answers the generic failure. Put in
  the caption what the picture cannot say on its own (the region or scale it spans). Over HTTP the endpoint is the
  JSON object, so the app's own client and tests read it as usual; everywhere else an agent reads it — a page
  prompt's resource, the in-page agent — its agent face carries `mimeType` and `caption` only. Nothing caps the
  size, and Anthropic refuses an image over 5 MB, so keep a picture well under that. It is never a model field.
- **A request schema asks for a relation's id, and a response schema names a nested model.** `serialize` sends a
  relation field as its id and the server never converts an object back, so publishing the related model's shape
  asked an agent for what the document layer cannot take. On the response side every entry inlines the transitive
  closure of every model it mentions (a `$ref` may not cross entries), and on an open catalogue 83% of the bytes
  were the same schemas repeated — so by default (`outputSchema: "shallow"`) a nested database model is published
  as `{ type: "object", description: "<ModelName>" }` and the returned model keeps every field of its own; an embedded scalar stays inline. Measured,
  that took a 347-tool listing from 1194KB to 532KB, and one user's paged `tools/list` to 320KB.
  `option.setMcp({ outputSchema: "full" })` (`AKAN_MCP_OUTPUT_SCHEMA`) restores the closure; `"none"` publishes no
  `outputSchema` at all — results still ship as `structuredContent`, and the text block stays on whatever
  `legacyTextBlock` said, because a client validates structured content only against a declared schema. Inside a
  `$defs` an id carries no `pattern` and nullability rides in `type: [T, "null"]` (an enum lists `null` too); a
  top-level argument keeps the spellings the OpenAPI document uses. **Know which bytes reach the model.** The
  provider tool definition a client builds from a listing carries the name, the description and the input schema —
  the Anthropic and OpenAI tool formats have no field for an output schema — so `outputSchema` is a wire and
  client-memory cost, and the model's context is spent on names, descriptions, input schemas and the number of
  tools. Curate those (`mcp: false`, `mcp: { cru: false }`, `readOnly`) to cut context; pick `outputSchema` for the
  transfer.
  Measured on a 219-tool user listing: the wire carried 366KB, the client reported ≈41.6k tokens for it, and the
  server's own count of names + descriptions + input schemas was 95KB — the same 41k at 2.4 characters per token.
  So `outputSchema` (`full` / `shallow` / `none`) moves wire bytes and client memory and **not one model token**;
  do not tune it expecting a context win. What does cost context: the tool count, and the input model inlined
  behind every `create*` / `update*` (22 such tools were 8.7k of those 41k; the heaviest single tool was
  `updateUser` at ~900 tokens) — `mcp: { cru: false }` on a model whose writes an agent has no business with is
  the lever that pays. A custom mutation whose arguments are plain ids is cheap (nine contract tools, 1.2k). In
  one line: `Person` for an act reserved for a person, `mcp: { cru: false }` for the tools whose input models cost
  the model tokens, and `outputSchema` for nothing that reaches the model at all.
- A refused endpoint answers the *same* "unknown tool" as one that does not exist. Never make that
  message more helpful — the difference is what enumerates your private surface. Every 401 and 403 is generalized
  the same way, the framework's `Access denied by guard: Admin` and an app's `No authentication with roles: admin`
  alike: the caller reads `You are not permitted to perform this action.`, because either sentence names your
  authorization structure to the one caller barred from it. A domain `Err` at any other status resolves through
  the dictionary and keeps its own words, placeholders filled.
- The `readOnly` / `destructive` / `idempotent` hints a client renders are derived from the endpoint type and key.
  A mutation named `remove`, `delete`, `purge`, `destroy`, `erase`, `wipe`, `drop`, `cancel`, `bulkRemove` or
  `bulkDelete` is destructive; `destructive: true` or `false` on the endpoint overrides that, for an `archiveOrder`
  no verb gives away. Clients are told to distrust hints; they are never a gate. `agentService.loop` does read this
  one: it refuses a destructive tool unless `approve` allows it.
- **`AKAN_MCP_READONLY=true` is the read-only-deployment valve, not the exposure switch.** It drops every mutation
  whatever it declared, and reports each one in the boot log like any other refusal. It also drops each `.prompt()`
  page's text tool, whose run renders the whole page; the prompts, the `.app()` tools and their views stay.
- OAuth resource metadata is published at `/.well-known/oauth-protected-resource` (and at that path plus the mount
  path, the spelling most clients try first). `auth.authorizationServers` / `AKAN_MCP_AUTH_SERVERS`,
  `auth.scopes` / `AKAN_MCP_SCOPES`, `auth.resource` / `AKAN_MCP_RESOURCE` and `auth.verify` configure it;
  `insufficient_scope` is enforced only once scopes are declared. Declare them only for tokens an external issuer
  mints: the built-in authorization server's tokens carry no scope, so beside it every one of them would be refused
  with 403. Naming an issuer changes three things at once: a request with no credential is answered 401 from
  `initialize` on (an MCP client starts its OAuth flow on nothing else), a token carrying no `aud` is refused (that
  issuer mints for its other resources too), and the challenge carries no `error` code (RFC 6750 §3.1 reserves it
  for a credential that was presented). A server naming no issuer keeps anonymous access and accepts a first-party
  token, which is bound by app and environment instead.
- **The boot log names every published entry with no dictionary `.desc()`.** An agent picks a tool by its
  description, so a missing one is a broken tool. What the framework generates has no text of its own and borrows
  the model's: the generated list reads the `.of()` label, and the base CRUD tools append the model's `.desc()` to
  their generated `Get X`. Write that model `.desc()` — it is the only text those entries can carry. There is no
  `akan quality scan` rule for this any more: a source scanner found the exposure only as an `mcp:` literal, and
  with exposure derived from the guards the resolved catalogue is the only place that can answer.
- A browser-hosted client needs `allowedOrigins` **and** the CORS answer the server sends back for those origins.
  Every other MCP client sends no `Origin` at all, and the one that does is matched against the server's public
  origin: the configured `auth.resource`'s when there is one (`libs/shared` derives it from the issuer, so a mounted
  app is always pinned), and only otherwise the forwarded host — which is as trustworthy as an edge that
  *overwrites* that header. The same origin names the `resource_metadata` URL in every 401 challenge.
  `AKAN_MCP_RESOURCE` is the pin for an app that mounts no authorization server.
- **One server, a host per tenant**: `auth.resolve(req)` returns that host's `{ resource, authorizationServers }`, or
  `null` for the fixed `auth`. Metadata, the 401 challenge, the audience and the `Origin` check follow it, shelves
  included: one host's token is refused on another, a token for the fixed `auth.resource` passes on all. The host in
  `req` is the caller's claim and a named one passes the DNS-rebinding check, so return only a host you looked up. It
  runs before authentication on every request, so cache the lookup; a throw answers 503.
- **Every call that executes an endpoint is rate-limited per caller** — `tools/call`, `resources/read` and
  `prompts/get`, never a listing. A caller is the bearer's session (`sid`), so one connector counts as one however
  many connections it opens; a credential-less caller is the address the proxy recorded, and callers with none share
  one bucket. Defaults are 120 calls a minute and 8 in flight, counted per process (N replicas grant N budgets); past
  either the answer is HTTP 429 with JSON-RPC `-32010` and a `Retry-After`, and an unknown tool name is counted like
  any other call. A client that hangs up gives its place back at once. Its handler runs on, and until it ends, five
  minutes at most, counts against four times `concurrent`, the most one caller may have running. `option.setMcp({ rateLimit: { calls, windowMs, concurrent } })`, `rateLimit: false` to turn it off;
  `AKAN_MCP_RATE_LIMIT=<calls>` or `<calls>/<seconds>` (`off` disables) and `AKAN_MCP_CONCURRENT`. The boot log says
  which is in force, and warns when it is off.
- **A `resources/read` uri that does not decode** — a stray `%` — is `Unknown resource`, not a server failure.
- **A caller's own mistake is reported as one** and never as a server failure: an argument that is missing,
  unparseable, outside its `enumOf`, or **undeclared** comes back as `isError` naming it — `additionalProperties: false` travels in the
  published schema and nothing on the wire enforces it — and so does a document that is not there, as
  `No <model> found for the arguments given.`, and an MCP App view also receives the 404 `base.error.documentNotFound`
  `Err` a browser would get. A prompt, having no `isError` to carry a refusal, answers `-32602`.
  A document missing on another server this one called (`fetch.clone({ origin })`) arrives as that server's 404
  `base.error.documentNotFound`, so a tool reads its dictionary sentence (`The requested item does not exist.`) and an
  MCP App view receives that `Err`; a prompt whose page reads it is `No screen exists for these arguments.`
  Only a real failure logs a stack; an agent can drive the rest at will.
- **Every failed call carries a code** beside the text, which reads as it always did. A tool error holds
  `_meta["akanjs/failure"]: { code, statusCode }` — in `_meta`, because a client checks `structuredContent` against
  the tool's `outputSchema` even on a failure — and a JSON-RPC error holds `data.code`, which tells apart what
  `-32602` files together: `unknownTool`, `invalidArgument`, `notReadOnly`, `unknownPrompt`, `unknownResource` and a screen's
  refusal, beside `tooManyRequests` and `internalError`. The code is the one an HTTP caller gets: a domain `Err`'s
  dictionary key (what `Err.is` matches), else the `AkanError`'s own code; a guard's 401 or 403 by its status alone
  (`unauthorized`, `forbidden`), since a guard's own code names its rule as its message does; a crash, or a 5xx whose
  answer names no bounded code, by its status (`internalError`). A 5xx's text is redacted but its code token is not,
  and it comes from the error's own JSON when that carries one, which can be a third-party library's. A code is a
  bounded key or camelCase token, never prose. No host hands `_meta` to the model, so what the model must act on
  belongs in the dictionary sentence.
- **Three revisions are spoken**: the modern `2026-07-28` and the legacy `2025-11-25` / `2025-06-18`, which are
  wire-identical over the POST-only surface this implements — a client whose proposal is not listed is told to
  disconnect. An unknown proposal is answered at whichever end of that list it is closer to, and an unimplemented
  method answers `404` to a modern client but `200` to a legacy one, whose era spends `404` on "your session is
  gone". **While an `.app()` may show as a view only the legacy pair is spoken**: `server/discover` answers
  `-32601` and `initialize` settles on `2025-11-25`, because claude.ai renders a view only for a server it reached
  through `initialize`. **So is it under `search`**, whose growing listing `2026-07-28` forbids. Any other app, or one
  whose RSC worker lists no `.app()`, speaks all three. `modern: true` / `AKAN_MCP_MODERN=true` offers `2026-07-28`
  anyway; `false` withholds it everywhere.
- **A modern-era request mirrors `MCP-Protocol-Version` and `Mcp-Method` into headers** (plus `Mcp-Name` when the
  body names one), and one that leaves a mirror out is refused just like one that contradicts the body: a gateway
  rule keyed on a header never fires for the request that omitted it. Legacy requests are not checked. Capabilities
  are derived from the catalogue; `prompts` is advertised when the build serves pages, since prompts are theirs.
- **An expired, wrongly-audienced or unverifiable bearer token is refused up front**, so an agent is told to
  authenticate rather than that the tool does not exist. The signature is checked through `auth.verify`, which the
  module that mints the tokens supplies (`libs/shared` does, from the app's signing secret); without a verifier the
  claims are read unverified and a token signed wrong, like an opaque one, degrades to an anonymous caller.
- **`/mcp` reads the `Authorization` header and nothing else.** The `cookie` header is deleted from the request
  before the account middleware runs, so a same-site page cannot drive `tools/call` on the visitor's ambient session
  — the request class `CrossSiteGuard` shields every mutation from, which this route never passes through.
- **Resource URIs**: `akan://<model>/{id}`, `akan://<model>/list` for the model's own list, and
  `akan://<model>/list/<sliceKey>` for a slice's. The root list takes no third segment on purpose — any token
  there is one a slice could also be named. **Those three are the whole set**, so only the generated reads that
  publish are addressable: a custom endpoint keeps its tool and gets no resource template, and the refused
  `light<Model>` read has no address either.
- **The catalogue is one language**, `en` unless `language` says otherwise: it is built once at boot and cached by
  clients, so there is no `Accept-Language` negotiation.

## Authentication — The Authorization Server Is The Same Process

`libs/shared/lib/_oauth` is an OAuth 2.1 authorization server (RFC 8414 metadata, PKCE `S256` only, RFC 7591
registration, Client ID Metadata Documents, RFC 9207 `iss`) served by the app that serves `/mcp`. Its `option.ts`
names the issuer and hands `McpAuth` a verifier, so mounting the lib is all an app does; the protocol engine it
delegates to lives in `akanjs/server` (`OAuthAuthorize`, `OAuthToken`, `OAuthRegistration`, `OAuthClientIdMetadata`,
`OAuthPkce`, `OAuthRedirect`, `OAuthMetadata`, `OAuthErrors`) and is unit-tested without a container.

- **Endpoints, at the origin's root:** `GET /.well-known/oauth-authorization-server`, `GET /oauth/authorize`,
  `POST /oauth/token` (form-encoded), `POST /oauth/register`, `POST /oauth/revoke` (RFC 7009, form-encoded, the
  same client authentication as the token endpoint). The consent step is `libs/shared/page/oauth/consent`
  — a server-rendered page whose two forms post to `/api/approveOAuthConsent/<requestId>` and
  `/api/denyOAuthConsent/<requestId>` and follow the 302 back to the client. The account's own controls are
  `fetch.listOAuthConnections()` (one entry per live grant: `sessionId`, `clientId`, `clientName`, `userAgent`,
  `createdAt`, `expiresAt`, `isCurrent`) and `fetch.revokeOAuthConnection(sessionId)`; the app renders the
  connected-apps page, the lib supplies the two endpoints and the `oauth.connectedApps` / `disconnect` /
  `noConnectedApps` / `currentConnection` translations. All of it is `mcp: false`.
- **Revocation closes a grant, not a token.** A refresh token or an access token both name one grant (the access
  token carries the lineage as `sid`); revoking either closes the refresh lineage and denylists the lineage id for
  an access token's lifetime, so a stateless token dies early — `/mcp` answers 401 `invalid_token` and
  `AccountMiddleware` treats it as anonymous, at the next call. `/oauth/revoke` answers an empty 200 whether the token
  was live, unknown, or another client's (RFC 7009 §2.2 — it must not double as a token oracle); only a failed client
  authentication is 401. Changing a password still revokes every session, browser ones included; disconnecting an
  app revokes that one.
- **A person may, a model may not.** The one honest marker of "a model is driving this call" is on the token: an
  access token minted here names its `client_id` and the MCP resource as `aud`, and a browser session carries
  neither; `SerAccount` declares those claims, so nothing casts to read them. Read it three ways, all in
  `@libs/shared/srvkit`: `.with(AgentCall)` hands the endpoint a boolean (drop `sendEmails` on an agent's say-so);
  `guards: [Every, Person]` refuses a model outright and, being `account`-scoped, hides the entry from every MCP
  listing (signing, paying, anything the page treats as a deliberate act); `isAgentCall(context)` inside a guard or
  service. All three read `context.origin === "mcp"` first — a field on `SignalContext`, never the trace, which can
  be absent — and the token second, so an agent's token used over plain HTTP is still an agent. `Person` also
  declares **`static agents = false`**, the guard-level marker the catalogue reads: an endpoint it guards is refused
  from the document itself (named in the boot log like `mcp: false`, with the guards' `static name`s — the explorer's
  filter labels, which need not be the class names), not merely
  hidden per caller at listing time — so the boot count, the size line and every agent's listing agree, and no
  second flag is needed. Any guard that admits no model may declare the marker; a listing still evaluates
  `account`-scoped guards per caller, so the two mechanisms compose.
- **The flow:** `POST /mcp` with no token → 401 with `resource_metadata` → the client reads the PRM, then the AS
  metadata, registers (or uses a pre-registered / URL `client_id`), opens `/oauth/authorize` in a browser → the
  server parks the request and redirects to the consent page (via `signinPath?redirect=` when anonymous) → the user
  allows → `redirect_uri?code&state&iss` → the client posts the code and its PKCE verifier to `/oauth/token` → an
  access token (1h, `aud` = the MCP resource, `iss`, `client_id`, `sub`, and the account's `self`/`me`) plus a
  rotating refresh token (30d; reuse revokes the family), unless the client's `grant_types` leave `refresh_token` out. The token is the app's own access JWT, so
  `AccountMiddleware` and every guard read it exactly as a browser session; nothing is scoped.
- **Invariants:** an authorization request lives ten minutes, binds to the first signed-in account that opens it,
  and is decided once; a code lives sixty seconds and is consumed on first exchange even if that exchange fails; a
  redirect URI must be registered and match exactly, loopback ports excepted (RFC 8252 §7.3); a refresh token is
  bound to the client it was issued to. A `client_id` that is an HTTPS URL with a path is fetched as a metadata
  document: the name is judged first (no address literal, no reserved suffix, no port), then resolved, and refused
  when any address is private, loopback, link-local, CGNAT or multicast; the fetch then connects to the address that was
  checked, or by name through `HTTPS_PROXY`, which has to refuse private addresses itself. While the document cannot be
  read, grants that exist go on with the copy last read, for 30 days, and a new sign-in is answered 503.
- **Per-app configuration** goes in `env.server.*` under `oauth`: `consentPath` and `signinPath` (with the basePath
  when the app has one — `/office/oauth/consent`), `clients` (pre-registered, with an optional `clientSecret`),
  `dynamicRegistration` (on by default, for clients without a metadata document), `allowedRedirectSchemes`
  (`["cursor"]` by default, for Cursor's desktop callback), `accessTokenSeconds` (3600, also how long a revoked
  access token can outlive its grant), `clientIdMetadata: { enabled, refusePrivateAddresses }` (both on; `enabled:
  false` turns Client ID Metadata Documents off and the metadata stops advertising them — Claude then registers
  dynamically instead), `issuer` and `resource` (only when a tunnel or an edge makes the derived origin wrong, since
  an MCP client compares the issuer byte for byte), `enabled: false` to take the server and the `/mcp` credential
  requirement away together. The signin page must honour `?redirect=` to return the user to the consent page.
- **Clients:** Claude Code — `claude mcp add --transport http <name> <origin>/mcp` and nothing else; it names its
  metadata document, opens the browser to `http://localhost:<port>/callback`, refreshes on 401. claude.ai — a custom connector by URL
  (needs public HTTPS; its metadata document, or the client id/secret entered with the connector; callback
  `https://claude.ai/api/mcp/auth_callback`). Cursor — the URL alone (DCR with a `cursor://` redirect), or a
  pre-registered client in `mcp.json` `auth` with `http://localhost:8787/callback` /
  `https://www.cursor.com/agents/mcp/oauth/callback` registered. A first-party browser token no longer opens `/mcp`
  once the issuer is named; `--header "Authorization: Bearer …"` needs a token minted with `aud`.
- **`JWT_SECRET`** (or `security.jwtSecret`) is required outside `local`; the boot refuses without it, because the
  derived fallback is seeded from the app, environment and repo names and forges an admin token for anyone who
  knows them.

## Fewer Tools Per Client — `shelves` And `search`

A client that pays for every listed tool on every turn can take a narrower listing; neither option changes who may
call what, since guards, `Person` and the rate limit apply as at the root.

- **`shelves: { runner: { endpoints: ["startTask", "taskInProject"], instructions } }`** serves a second listing at
  `<path>/runner` with only those entries, under its own `instructions` (none if unset, never the app's), and no
  resources, page prompts or MCP Apps. It is its own OAuth resource (`<resource>/runner`, metadata at
  `/.well-known/oauth-protected-resource<path>/runner`) and also takes a token issued for the root, which is what
  the bundled authorization server issues. Shelves merge by name across `setMcp` calls; a name that is no lowercase
  path segment, or an entry no signal has, fails the boot.
- **`search: { listed, limit?, keywords? }`** lists only `listed` at the root, plus `findTools({ query })` and
  `readTool({ name, args })`. A tool `findTools` returns joins that caller's listing (announced as
  `notifications/tools/list_changed` on the call's own stream) and is then called by its own name, so a client still
  asks before each write; `readTool` runs a published query at once and refuses a mutation (`notReadOnly`).
  `keywords` adds words a tool is found by — the users' language, Korean included. The found set lives in the app's
  cache for 24 hours per credential (per address without `auth.verify`), and in the process when there is no cache.
  With `modern: true` a client of `2026-07-28` keeps the listing it was first given: put every write it needs in
  `listed` or on a shelf.

## Page Prompts — `page().prompt()`
**A prompt is a screen.** There is no `prompt()` on `endpoint()`: the page file declares it —
`page().param("projectId", ID, { desc: "The project to brief." }).prompt("briefProjectTickets", "Brief the ticket
board of one project.").render(…)` — and that is the whole surface. `prompts/list` is every page carrying
`.prompt()`; its `.param()` stages are the required arguments and its `.search()` stages the optional ones, a list
argument is comma-separated on the wire and its description says so, and an `ID`/`Int`/`enumOf` value is checked by
the page's own declaration. `prompts/list` shows only the screens whose route `.guard()`s admit the caller; a listing
knows no arguments, so a guard that reads one admits there and is checked again on the call. **`prompts/get` runs the
route's guards, then the page's body** — root layouts, layouts, then the page's `.render()` — in the RSC worker under
the caller's bearer token, the way a tab would open it. Nothing is rendered:
the JSX comes back as an element tree nobody walks, no client component runs, and the screen's data footprint is
exactly the `fetch.*` queries its body made, with the arguments it made them with. The answer is the description as
the first message (priority 1), one embedded `resource` per query masked by that endpoint's return model and
addressed by the `akan://` uri the tool answers to (`akan://<toolKey>?args` for a custom read) — one document read
in two shapes, a layout's `project` beside the page's `lightProject`, travels once as the larger — and a closing
`Tools for this screen: …` line naming the published tools of the modules the screen fetched from, minus the reads
whose answers are attached above and filtered to what this caller may see — which is how a model reading a ticket
board is handed the ticket tools and not three hundred. Lists are cut to `promptBudget` (60,000 characters;
`option.setMcp({ promptBudget })`, `AKAN_MCP_PROMPT_BUDGET`), largest first, and the cut is said: `Attached the
first 20 of 341 rows of \`ticketListInProject\`; call it for the rest.` Only lists are cut — a single document rides
whole, so the budget is what the lists are trimmed to fit under, not a ceiling a screen of large documents cannot
pass. A layout's own queries (a project selector's `projectListInOrg`) are part of every screen under it and are
attached too. **No argument fallback**: a required argument left out answers one message — `No projectId was named for
"briefProjectTickets". Find it with \`projectListBySearch\`, then run this prompt again with projectId=<id>.` —
and runs nothing, because a prompt cannot re-run itself and context filled in on a guess would never be used. A
page that redirects (a `.guard()`, `getSelf({ unauthorize })`), or whose `fetch.*` a guard refuses with 401/403, answers the 401
credential challenge when the call carried no token and `This screen is not available to the signed-in account.`
when it did — the same sentence for both, so a refused id is never confirmed to exist; `router.notFound()` and a
404 from a query are `No screen exists for these arguments.`; anything else the body throws is `The page failed to
load.`, with the cause in the server log only. **The description is the only instruction.** `<Agent.Guide>` is for the in-page agent, whose
levers are the screen's controls, and is never read here, where the levers are the API — so write the description
in English, in the API's vocabulary, and put a computed rule (the legal status transitions) into it as a static
table the model combines with the attached state. Names match `^[A-Za-z0-9_-]{1,64}$` and share one namespace with
every page's `.app()`s; two pages claiming one name fail the listing. An API-only build (`web: false`) publishes no prompts, and the
in-page chat lists none of them: its `/` menu is its six built-in commands. Pick which screens to publish by this
rule: a page taking no arguments is the most useful prompt, since MCP has no completion — one taking an id is for
when the id is already in hand.

## MCP Apps — One Component Of A Page, Drawn In The Chat
**`page().app(name, description, load)` publishes one component of a screen.** `load` takes the page's typed
arguments and `lang` and returns the element — usually a `Zone` fed by unawaited `fetch.*` fields — and on the web that
element reaches `.render()` as the argument named `name`, so the page draws it where it belongs:

```tsx
export default page()
  .param("ticketId", ID, { desc: "The ticket to show." })
  .app("showTicket", "Show one ticket with its status and assignee.", ({ ticketId }) => {
    const { ticketView } = fetch.viewTicket(ticketId);
    return <Ticket.Zone.View view={ticketView} />;
  })
  .render(({ ticketId, showTicket }) => (
    <div className="flex flex-col gap-4">
      {showTicket}
      <Ticket.Util.Close ticketId={ticketId} />
    </div>
  ));
```

- **Each app is a read-only tool** of its name, whose arguments are the page's `.param()` (required) and `.search()`
  (optional) stages, marked `readOnlyHint: true`. A call checks the arguments, runs the route's `.guard()`s, then the
  app's `load` alone — no layout body, no `.render()` — and answers the briefing a prompt would give for what that load
  fetched, plus `Open the full screen: <url>`: what a client without the `io.modelcontextprotocol/ui` extension
  (Claude Code, Codex) reads. A refusal is a tool error with the prompt's sentences. Several apps may sit on one page;
  names share one namespace with the prompts, and an endpoint keeps its name over an app's, with a boot warning.
- **`load` may only query.** A mutation, a file upload, a room subscription or a message sent while it runs throws
  `base.error.mutationInApp` before anything is sent — on the server through every `await`, in a browser for its
  synchronous part, `{ duringRender: true }` or not. The buttons and forms that write stay in `.render()` around the
  element (the `Close` above), and gating stays in `.guard()`: a `getSelf({ unauthorize })` inside `load` would
  redirect a view.
- **A host that declares the extension** (claude.ai, Claude Desktop, ChatGPT, VS Code, Goose) is also given
  `_meta.ui.resourceUri` (`ui://<app>/apps/<name>`) and draws the app's own view in place of the result: one HTML
  document per app, which `akan build` writes to `mcp-apps/<name>.html` beside `csr/` and `akan start` writes to
  `.akan/artifact/mcp-apps/` when a host first reads it. The view runs `load` again with the route values the result
  names in `structuredContent`, and its first queries are answered from that call — carried in the result's `_meta`,
  the one part no host shows the model — so the first paint costs no round trip; every later call is relayed by the
  host as `tools/call` under the host's token.
- **The view is the component, not the page.** It bundles the page with `.render()`, `.head()`, `.loading()` and
  `.guard()` blanked, so it carries what the loads reach and nothing else, and draws the element inside the
  `_overrides.tsx` over the page and the root layout's `McpAppRoot` (`System.App`: its theme, fonts and providers, with
  no frame, router or websocket). An `_overrides.tsx` the web draws outside the root layout (on its folder, or on one
  above it with no layout of its own) wraps `McpAppRoot`, so the toasts and approvals it draws take it too. No layout
  body runs there, so a layout's `<Agent.Guide>` never reaches the host; one inside the element does. A view never
  moves: a link or `router.push` to one of the app's screens opens that screen's web page through the host (basePath
  kept), a fragment of its own screen scrolls it, and `router.back()` / `router.refresh()` do nothing. A host loads one
  file, so every `lazy(() => import(…))` the loads render is inlined; the view build marks a `const X = lazy(…)` pure,
  so a barrel's, the page's own that only `.render()` drew, or an override manifest's that nothing renders is dropped,
  while a `lazy()` called anywhere else stays.
- **What a view may call** is every published tool, and every endpoint kept off the shelf by `mcp: false` alone or
  the generated `light<Model>` read, listed with `visibility: ["app"]` — which a host offers to the view and never to
  the model; a `Person` guard still refuses one. Visibility is a host's UX, not authorization: the guards decide, as
  everywhere. A client that did not declare the extension is listed neither those tools nor the `ui://` resources, a
  call to one answers `Unknown tool`, and an app tool's result carries none of the view's data for it.
- **The capability is read per request.** A legacy client declares it once at `initialize` and is issued an
  `Mcp-Session-Id` (`ui.<nonce>.<signature>`) that stores nothing: the app signs it, and an id the app did not sign is
  served as a client without views. With `modern: true` a modern request carries the capability in `_meta`. A client
  that declares nothing is issued no session, exactly as before.
- **A read-only deployment keeps its apps.** With `readOnly` / `AKAN_MCP_READONLY` the app tools, their resources and
  views stay, since a load may only query, and the result says so in `_meta`; the view refuses a write before it
  reaches the host with `base.error.readOnlyDeployment`, toasted in the person's language. A `.prompt()` page's text
  tool is dropped, since its run renders the whole page; the prompt stays.
- **`.prompt()` is a briefing, never a view.** Its page is also a text tool of the same name, marked
  `readOnlyHint: false`, since running the page makes its own `fetch.*` calls; like any render it refuses a mutation
  with `base.error.mutationInRender` unless the call passes `{ duringRender: true }`. To have a host draw part of that
  screen, declare an `.app()` beside it.
- **The view has no network.** `connect-src` stays closed; the app's own origin is opened for what a page loads by
  URL — fonts (served with `Access-Control-Allow-Origin: *`) and stored images — and every root-relative URL the
  page writes is pointed at it, since a host may block the document's `<base>` (Claude does).
  Cookies and Web Storage are in-memory, and the websocket, live sync, pubsub, the reconnect overlay and
  `<Agent.Chat />` are off.
- **The view looks like the host.** Its neutrals (`--background`, `--foreground`, `--muted`, `--border`, `--ring`) and
  `--font-sans` / `--font-mono` follow the host's theme variables, its theme follows the host's, and so does its
  language when the app speaks it; the app's brand colors and radii stay its own.
- **The host's model drives the component too.** The view offers the host the tools the element publishes — the
  surface `<Agent.Chat />` reads: `st.tool`, the form setters, `fill<Model>Form`, `readScreen` / `readState` /
  `highlight` — and, to a host that takes it, the view's context (route, live state, `<Agent.Guide>`) through
  `ui/update-model-context` whenever it moves. A tool that declares `confirm` asks the person in the view through
  the `AgentApproval` slot, whatever the host asks on its own; a card tool, which a person answers in a chat, is not
  offered.
- **A person tapping in the view acts with the agent's token**, so `isAgentCall` is true and a `Person` act is
  refused there. That act belongs on the web page the result links to. The view holds no token: it is handed the
  caller's claims, and each call it makes is relayed and judged by the guards.
- **A view's call answers what a browser would get**, in `_meta` beside the masked result: the value with its
  `visual` fields, or the domain `Err` with its key and data, toasted in the user's language. A refusal and a crash
  stay generalized. A load that throws, or a read that fails while the element draws, shows what the call would have
  answered, in the person's language (English or Korean): `No screen exists for these arguments.` for a 404 (a record
  removed since the call), `This screen is not available to the signed-in account.` for a 401 or 403, and `The page
  failed to load.` for anything else; a download (`<a download>`, a data table's export) goes to a host that saves
  files.
- `option.setMcp({ apps: false })` / `AKAN_MCP_APPS=false` publishes no page tools: no app is published and every
  prompt stays a prompt only. `web: { csr: false }` publishes the app tools with no view, and an API-only build
  (`web: false`) has no pages to publish.
- **`{ static: true }` sends the app as HTML to a host that runs no view.** `.app(name, description, load,
  { static: true })` marks the tool `_meta["akanjs/static"]: true` wherever the server renders pages, view or not. A
  `tools/call` whose `params._meta["akanjs/render"]` is `"html"` then gets, after the usual blocks, an embedded
  `text/html` resource `ui://<app>/static/<name>`: one document drawn under the caller's credential after the route
  guards, with the load under the same query-only rule — the element inside the root layout's `McpAppRoot` (no
  `_overrides.tsx`), the layout's theme as `data-theme`, `<base href="<web origin>/" target="_blank">`, the stylesheet
  as an absolute link, every Suspense boundary resolved in place, and no `<script>`: no view, no Flight payload,
  nothing runs. Mark an app static only when its server render is the whole picture — nothing hydrates, so a client
  component shows its first state and a button does nothing.
- **A static app sends no HTML, and the call answers as if none was asked** (with a server warning), when the guards
  refuse, the drawing fails or passes 1 MB, the body is empty or a fallback stands in for content, or a component needs
  a browser: `lazy(…, { ssr: false })` says so itself, and a component whose look only a browser finishes (a canvas, a
  chart drawn in an effect, data read after mount) calls `needsBrowser()` from `akanjs/webkit` while it renders.

## Progress Reporting
**`McpProgress.report(n, { total, message })`** reports progress from anywhere inside a call, a service or adapter
frames down included, and is a no-op when nobody is streaming — so the same code runs unchanged over HTTP, a
websocket, and in tests. `McpProgress.streaming` says whether anyone is reading, for a report whose message
costs something to assemble.

## Calling The Catalogue In-Process — `AgentToolsRole`

A server-side agent loop or a queue job reaches the same catalogue with no token and no loopback request:
`plug(AgentToolsRole)` in a service, then `listAs(account, { allow })` for the tools a model is offered and
`callAs(account, { id, name, args })` to run one. It adds every `mcp: "agent"` entry, and everything above still
holds — `mcp: false`, the exclusions, `readOnly`, `Person`, the account guards, masking and the refusal text — and
the call's `origin` is `"mcp"`, so `isAgentCall` and `.with(AgentCall)` treat it as an agent's. `allow` only
narrows. It is built from the DI registry, so a batch server, which mounts no `/mcp`, has it too; the per-caller
`/mcp` budget does not apply, an endpoint's own `rateLimit` does. A tool's failure never throws: it comes back as
the result's `error` and `code`. An adaptor may plug the role too. Neither method works before the server has built
its endpoints, so a call from an `onInit` throws `InjectError` `notInitialized`; call from a request, a job or a
schedule. A page's `page().app()` tools are left out: `/mcp` `tools/list` shows them, `listAs` does not, and `callAs` answers `Unknown tool`.

- **The account is trusted as given.** It is put on the call after the middleware chain, so pass one the server
  resolved, never client input, and resolve a stored one again before reusing it: a revoked session is not noticed.
  Its `machine` field is removed, since only a verified machine token may set one.
- **`headers` are forwarded without `authorization`, `cookie` and `origin`**; `ip` is what `getClientIp()` and an
  ip-scoped `rateLimit` read. Without it that limit counts the call by its account.

## A Server Agent Loop — `agentService.loop`

`this.agentService.loop(request)` runs a model over that catalogue until it answers, with no browser — a queued
task, a scheduled run, a reply to a mention. It is an async iterable of `text`, `toolCall`, `toolResult`, `usage`,
`compacted` and `awaiting` events that ends in exactly one `done { stop }` or `error`, and it waits for the consumer
at every event.

- **Who it acts as.** `account` is a snapshot the server resolved; `principal` is a stored id that
  `option.setAgentAccountResolver((principal) => account | null)` resolves at the start and before every round, so
  a revoked one ends the run as `"unauthorized"`, as does a missing or falsy `account`: there is no anonymous run.
  Neither is ever client input. The model is offered `allow` ∩ what
  the account sees on `/mcp`, and a call to a name that round did not list is answered as an unknown tool, neither
  asked about nor run. A request with no `allow` array is an `error`.
- **Toolkits.** `toolkits: { calendar: { description, tools } }` groups names of `allow` so a round need not carry
  every tool. A tool in no toolkit is listed every round, beside `openToolkit({ name })`, whose description lists
  every toolkit and reads the same on each round, open kits included. An opened toolkit's tools are listed from the
  next round on, until a compaction keeps no message using it; `openToolkit` never reaches `approve` and counts as no tool call. A resume reopens what stored calls and a
  summary opened. A kit's `instructions` come back with what it lists; `asked: true` sends its open to `approve`.
  `listed: [kit or tool]` lists those from round one, for good. `search: { keywords?, limit?, rank? }` adds
  `findTools({ query })`, listed every round, which lists the closed kits' tools it ranks, as an open does; pass
  `keywords` in the words members ask in. `toolBudget` caps the characters of loaded definitions, unlisting the least
  recently used. A run with toolkits stores `listed`, the tool names, on each assistant message, and sends the kits'
  other tools as `deferred`: `AnthropicLlm` declares those from round one and lists or withdraws each with a tool
  change before the answer it applied to, so opening a kit leaves earlier turns, their thinking included, as sent.
- **The open screen's tools.** `clientTools` takes `new AgentClientTools().list()` from a page the member has open
  (`akanjs/ui`), sent over your own transport. It is client input: a name an endpoint holds is dropped, every one
  counts as a write whatever `readOnly` it was sent with, and past 128 tools, 200,000 characters of definitions or
  64 levels of nesting the run ends with `agent.error.clientToolsRefused` (413, `data.limit` `"tools"`, `"chars"` or
  `"depth"`). Which of them may run after a read is the app's to say, in `approve`, by name. The run never runs one:
  `approve` is asked, then the run ends `awaiting` with `client: true`. Have the page `run(call)` and resume with
  what it returned as `answer` — or `answer: { id, error }` when no page answers. The page keeps its own rule beside
  the run's: `run(call)` asks the member through `host.approve` when a call that changes something follows a `taint:
  "source"` read. The run's rule below is the wider one, counting every result, the page's included, so with no
  `approve` a client call is refused once the run has read anything; an `approve` that allows a client call leaves
  that question to the page. Each answer stores `listed`, and `lent` holds a lent definition once, so a later run
  whose page lends other tools still declares the earlier ones to `AnthropicLlm`, withdrawn.
- **Asking the member.** `ask: true` lists `askUser({ question, choices?, multiple? })`, the in-page chat's own tool.
  A call ends the run `awaiting` with `question: true`; put the question to the member and resume with
  `answer: { id, result }` — or `{ id, error }` when they dismiss it. It never reaches `approve`, counts as no tool
  call, and `untrusted` never sees the answer. A `clientTools` entry by that name is dropped.
- **Answering a parked call.** `answer` is the only way in for what a client sends, and `messages` holds only your
  own user messages and what `onMessage` handed over: never append a client's result to them. Never take `messages`
  from a request either: store what `onMessage` hands out, and pass from the client only `answer`, as a tool message
  a client wrote reads exactly like one the run stored. Pass `answer` only after an `awaiting` event with `client`
  or `question` named that call. `approve` is not asked about an answered call, as nothing runs on the server, so an
  answer given for a call `approve` deferred, or for one a run died before parking on, is stored as it stands. A run
  parks on one call, the first of its last batch that nothing answered, so `answer` is accepted for that call alone
  and only when it is a client tool's or `askUser`'s. The run names the result after the call, whatever name was
  sent, hands it to `onMessage`, emits it as a `toolResult` and runs the calls the batch has left. Every part of it
  is bounded: `result`, `error` and `changes` as one value are clipped at 20,000 characters like a tool's result,
  `code` is kept only when it is a failure code, and of its `attachments` the first four carrying `data` or `text`
  are kept, never a `url`. An endpoint tool's call is answered only by running it: an `answer` naming one, a call
  the run has not reached, or a call already answered ends the run with `agent.error.answerRefused` before anything
  runs, and a resume without it carries on. Only `askUser`'s answer is the member's own word; a client tool's always
  taints the run, by the rule below. A call parked with `connect` takes one answer only, the user's refusal as
  `{ id, error }`; see "Calling Another Server".
- **Other servers.** `remotes` takes other MCP servers, each a toolkit named after it: none is listed or contacted
  until the model opens it, and its tools then read `<name>.<tool>`. See "Calling Another Server" below.
- **Writes after a read.** What a tool returns may be text someone else wrote, so the run is tainted from the first
  result of a call that ran — an endpoint tool's or a client tool's, an error included — and every later call
  reaches `approve(call, { tainted, tool, client })` with `tainted` set, and `client: true` when the call is to a
  page's tool. `askUser`'s answer, `openToolkit`'s and a call the run refused without running taint nothing. A
  remote is the exception on each count: opening one taints the run, and so does any call into one, refused or not,
  whatever `untrusted` returns and with none given. Text the request itself carries from another party taints the
  run before any tool has run: a `context` block marked `untrusted: true`, and a user message's `references`, the
  records it points at. With no `approve`, a write in such a run is answered with the code `writeAfterPageText`
  for the rest of the conversation, as the stored messages keep the reference: only `approve` decides it.
  `context` reaches the model as data in a user turn, never in the system prompt, and a marked block is fenced as
  page content. The run stores a marked block's context message, and each assistant message it writes while
  tainted, with `tainted: true`, so a resume and the next ask in that conversation keep the taint. A batch is judged before it runs, since the model wrote it
  before reading its results. Without `approve`, a `needsConfirm`
  tool — on this catalogue, a mutation with the `destructive` hint above — is refused, and so is every write once
  tainted: such a run writes only in the batch written before any result, and a later write is answered with the
  code `writeAfterRead` and a sentence naming the two ways on. Pass `approve` to decide those calls, or pass
  `untrusted(result)` to say which endpoint results carry another party's text: `(result) => !own.has(result.name)`
  trusts the endpoints you name, and `() => false` trusts every endpoint result, which is right only when nothing
  they return was written by anyone but the app and the member. No endpoint option says whose text a tool returns —
  `readOnly` says only that it changes nothing — so the predicate is where that is declared. It is never asked about
  a client tool's answer, which taints the run whatever it is named: a page may lend a tool under the name of an
  endpoint this run does not list, and a predicate reading names would trust it. Only `approve` lets a write follow
  a page's answer. `"defer"` holds that call alone: the rest of its batch runs or is refused as judged, then the run
  emits `awaiting` per held call and ends as `"awaiting"`. A question, client tool or open after a held call waits
  behind it, as only the first unanswered call takes an `answer`. A resume asks `approve` about the held calls alone,
  `tainted` rebuilt from every stored result.
- **Resuming.** Store each message `onMessage` hands over — it is awaited, and a retried run may hand one over twice
  — and call `loop` again with them. A stored result is read as the answer to the call its id names, under that
  call's name. It is judged as an endpoint's only when that call names an endpoint this run lists: any other, a
  page's tool, a remote's, the open of a remote or a tool this run no longer has, taints the run without asking
  `untrusted`, whatever mark it was stored with. The run's own answer to a tool name the model made up,
  `Unknown tool: <name>.` with nothing beside it, taints nothing, and neither does its own sentence for a connection
  the user refused. Keep `ask`, `toolkits` and `remotes` the same for
  the life of a transcript: a stored `askUser` or `openToolkit` answer is the run's own only under the options it
  was given with, and one whose name the page lends taints. Trailing calls nothing answered go to `approve` again before any model call, and the taint is rebuilt from
  the `tainted` marks on stored messages and by re-applying `untrusted`, which sees a result whole during the run
  and clipped on a resume; with no `untrusted` every stored tool result taints, a refusal included, as a resume
  cannot tell one from a result. Store every message whole, marks, `listed`, `lent` and `providerContent` (the model's
  thinking, replayed verbatim) included, and the `context: true` user messages: the run stores its `context` once,
  where it was first sent, and again only when it changes. Such a message is the app's data, not the member's words. `compacted` says the first `replaced`
  messages are now `summary`; its `tainted` marker stands in for the results it replaced, and a summary with no
  marker counts as tainted. A batch's results reach `onMessage` one tool message a call, as each call finishes, so a
  resume runs only the calls that had not finished, even after a crash mid-batch. It cannot tell a call that was
  running when the run died from one that never started: both go to `approve` again and run again, so a write that
  must not land twice needs an idempotent endpoint, an `approve` that defers it, or a `claim`. An answer that was
  stopped or broke off is stored with what had arrived and `cut: true`: the next ask sends it with a note, and a run
  repeated with nothing said after it asks for that answer again. A stored result of that batch
  which `untrusted` marks taints them too: a resume judges on everything stored, where an uninterrupted run judges a
  batch before any of it runs.
- **Resuming once.** The loop knows of no other run, so two resumes from the same messages, a double click on an
  approval, both run the call. Pass `claim(call, { tool })`, awaited right before a call runs, where only `true` runs
  it: insert a row per conversation and call id under a unique index and answer whether this run wrote it. The other
  run runs nothing and ends `awaiting` with `claimed: true`. A run that died after its claim left a row and no result:
  once the row is old, have `approve` answer `{ deny }`. An `answer` is not claimed; take it once in your own
  endpoint.
- **Metering.** Each model call, compactions included, is its own turn for the request policy, the quota and the usage
  hook. It gets a fresh `id`, `loop { id, round }`, a copy of the request's `meta` — server-set, so it may key billing
  — and the request's `ip` and `headers`, empty unless given. A provider that sends no token counts is metered at an
  estimate, `estimated: true` on the report and the `usage` event. The relay's default size caps skip loop rounds,
  except in a run that lists `clientTools` or names `remotes`: its turns carry `loop.client` or `loop.remote`, and one
  past `AgentRelayPolicy.defaultLimits` ends the run with `agent.error.requestRefused`. A refused quota ends the run
  as `"quota"`; a quota hook with no answer in 30 seconds, as the error `base.error.gatewayTimeout`.
- **Limits.** `maxRounds` (12), `budget { tokens, toolCalls, wallMs }` (`"budget"`), `signal` (`"aborted"`) and a
  provider cut (`"length"`). A model that wrote neither text nor a call ends the run as `"end"` with `noAnswer: true`
  on `done`: tell the person (`l("base.agentNoAnswer")`); a new message of theirs goes on. A limit that is not a valid
  number is an `error` before any model call. `wallMs` and `signal` also end a run waiting for its turn, on a tool or
  on a hook; `onMessage` alone is always waited for. `callAs` cannot cancel a call, so the run stops waiting and
  answers it with an error saying it may still finish; a resume does not run it again, and the endpoint runs on with
  its outcome unreported. There is no preamble unless `preamble` gives one; with no `instructions` either, a short
  neutral prompt stands in, as each adaptor's own fallback is about a screen. `compact { at, keep }` summarizes the
  head from up to a quarter of `at`, and a tool result is capped at 20,000 characters as the browser caps it. Without
  `ip`, an ip-scoped `rateLimit` counts its calls by the account.
- **A refusal for length.** With `compact` set, a round whose call fails as `agent.error.contextOverflow` compacts
  regardless of `at` and asks once more, as one round; a second refusal, or nothing to cut, ends the run with the
  error. An adaptor with its own size cap throws that error with `{ limit, requested }` in its own unit, bytes
  included, and the run lowers `at` to where that request would have fit.

## Calling Another Server — `remotes`

The other direction: an agent running here calls another server's `/mcp` as the signed-in user. Any akan app is such a
server already, and so is any MCP server of a revision from `2025-06-18` to `2026-07-28` that speaks OAuth 2.1 with
dynamic registration.

```ts
// lib/option.ts — off by default, since it lets a signed-in user make this server call an address they name
export const option = new AkanOption<ModulesOptions>().transformEnv((env) => ({ ...env, remote: { enabled: true } }));

// a service that runs the loop
const remotes = this.remoteService.sources(account, [
  { name: "shop", url: project.serverUrl, description: "Orders and refunds of the shop this project runs." },
]);
for await (const event of this.agentService.loop({ account, allow, messages, remotes, approve, onMessage })) {
  if (event.type === "awaiting" && event.connect) /* tell the page: this run waits for a connection to event.connect */;
}
```

- **A connection is the user's own OAuth grant at the other server.** `libs/shared`'s `remote` service registers this
  app there once, sends the user to that server's consent page, and keeps the tokens sealed on the server. The other
  server judges every call by its own guards, as it judges any agent's, so `Person` endpoints stay closed. Accounts
  are never matched across servers.
- **Connecting happens in the chat.** Opening a remote the account has no connection to ends the run `awaiting` with
  `connect: "<name>"` and leaves the call unanswered. Render `<Remote.Util.Connect url={…} onConnected={resume} />`:
  it opens the other server's sign-in in a window and calls back once `page/remote/callback` finished the exchange.
  Resume with the stored messages and no `answer`, and the run opens the toolkit itself. When the user declines,
  resume with `answer: { id, error }` for that call. The `error` only says that they refused: the run stores a
  sentence of its own naming the remote, coded `remoteDeclined`, as the open's result and goes on, and none of your
  text reaches the model or `onMessage`. That sentence taints neither this run nor a later resume, while the error
  of an open that failed still does. The stored messages do not say why a run stopped at an open, so a refusal is
  taken for any first unanswered open of a remote, one in a batch `approve` deferred included: all it does is keep
  that open from running, and the rest of the batch is judged as usual. An `answer` carrying a `result` for an open
  is refused with
  `agent.error.answerRefused`, as only the server sees whether a connection exists.
- **What a remote lists and returns is another party's text.** Opening a remote taints the run, whatever `untrusted`
  says and with none given: its tools' names, descriptions and schemas reach the model with the open, and so does
  the error of an open that failed. A resume reads it off the stored call, mark or no mark: a stored result of a
  `<name>.<tool>` call, or of an `openToolkit` call that names a remote, taints unasked. An open that only asks the
  user to connect taints nothing. A call's arguments leave for that server,
  and `readOnly` is the remote's own word for its tool, so a request with `remotes` and no `approve` is refused
  before any model call, as `base.error.requiredArgument` naming `approve`: pass one with `remotes`. It is told the
  target as `state.remote`, and hears a tool the remote does not call read-only as a `needsConfirm` one. Show the
  user that server's name and the arguments before allowing a write: a record on one server can ask the model to
  write to another.
- **Names.** A remote's `name` is `[a-z][A-Za-z0-9]{0,15}` and may not be a toolkit's. A tool name too long or with
  characters a provider refuses is listed under a shortened alias and still called by its real name. A run takes
  at most 120 tools from one remote, a description to 1,000 characters and a parameter schema to 8,000, and stops
  listing at 120,000 characters in all; the open's result counts the tools left out as `omitted`. Pass `allow` in
  the remote's entry to choose which tools those are. A run keeps at most four remotes open, as each listing rides
  every later round: the open of a fifth is answered with an error and that server is not contacted. The run's rounds
  meet the relay's size caps (see Metering).
- **A call's answer.** The run keeps `result`, `error`, `code`, `changes` and `attachments`, bounded as an `answer`'s
  are. `result` is the remote's `structuredContent`, as `{ text, structuredContent }` when its text says something else;
  an app's is its text. A write not answered in two minutes (`remote.callTimeoutMs`) says that it may have been made.
- **Addresses.** `url` is the server's address or its MCP endpoint; a bare origin means `/mcp`. Every request goes
  through `RemoteFetch`: https only, no private address, no redirect, the checked address pinned. A local run
  (`operationMode: "local"`) reaches loopback over http; `remote.allowUrl` narrows the addresses an app accepts.
- **A screen in the result.** When the called tool is a `page().app()`, the `toolResult` event carries `view`
  (`{ remote, tool, args, href?, static?, resourceUri? }`) beside the result, without an `href` or `resourceUri`
  longer than 2,048 characters. It never reaches the model or `onMessage`; store it yourself and draw `<Remote.Zone.Screen url tool={view.tool} args={view.args} href={view.href}
  drawn={view.static} />`. For an app the other server declared `{ static: true }` the card asks `remoteScreen` for
  that server's script-less HTML when it scrolls into view and shows it in a frame that runs no script; for any other
  app, draw `<Remote.Zone.View url tool args uri={view.resourceUri} href />`: it frames that server's view (its
  client bundle) with scripts on but no origin, under a policy that lets it load only from that server and connect
  nowhere, and relays the view's own calls to that one server through `McpAppHost` (`akanjs/webkit`). A view cannot
  write into the model's context, and a link it opens must stay on its server. Both cards fetch again on every draw,
  as what the user may see can change. A view weighs over a megabyte, so prefer `{ static: true }` on the other server for anything a person only reads.
- **Not published onward.** The connection endpoints take `Person` and are `mcp: false`, and remote tools exist only
  inside the run, so an agent on this app's `/mcp` never reaches a user's other servers.

Without `libs/shared`, build each entry from `RemoteSource` (`akanjs/server`) with your own `access { token, renew }`.

## Rolling MCP Out To An App

The goal of exposing a service over MCP is that a person uses it through an agent instead of through the page:
one browser consent (the app's own sign-in included), then an hour-long access token and a thirty-day rotating
refresh token stand in for every later sign-in. The token is the app's own access JWT, so what an agent may do is
exactly what that person may do over HTTP — nothing is widened and nothing is scoped. Do these in order; steps 2
and 3 are the ones whose omission shows up as a 404 or a doubled basePath on the consent page.

1. **Mount the lib that carries the authorization server** (`libs/shared`) and confirm `lib/_oauth`,
   `page/oauth/consent` and `srvkit/oauthServer.ts` are present. Its `option.ts` declares `auth` for `setMcp`, and
   `setMcp` merges field by field in mount order with the app last — the app never restates `auth`.
2. **`akan.config.ts`: `syncPageLibs: true`** (or the lib's name in an array). `akan sync <app>` links the consent
   route under every basePath the app declares; the link folder is generated and never committed.
3. **`env.server.*` → `oauth`.** `consentPath` / `signinPath` carry the basePath the browser sees
   (`/office/oauth/consent`, `/office/signin`) and are omitted for an app without one. The server hands the
   sign-in page `?redirect=` as the app's router names the route — basePath removed — because `router.push` puts
   the locale and basePath back; the app adds nothing. `issuer` (`AKAN_MCP_AUTH_SERVERS` for the resource side)
   only behind a tunnel or an edge that renames the host, `resource` (`AKAN_MCP_RESOURCE`) only when `path` moved
   off `/mcp`, `clients` + `dynamicRegistration: false` only for a deployment that closes registration.
4. **The sign-in page honours `?redirect=`** by passing it unchanged to the password and SSO controls — a
   router-space path, never prefixed by hand. Accepting it needs only `startsWith("/") && !startsWith("//")`.
5. **`lib/option.ts`: `option.setMcp({ instructions, legacyTextBlock: false })`** (`AKAN_MCP_INSTRUCTIONS`,
   `AKAN_MCP_LEGACY_TEXT`). Leave `readOnly` (`AKAN_MCP_READONLY`) off when the point is to let people *use* the
   service; it is the valve for a deployment that must not write, not the way to curate.
6. **`JWT_SECRET`** (or `security.jwtSecret`) in every deployment outside `local`; the boot refuses without it.
7. **Read the boot log** — `MCP catalogue: tools=… · listing …KB`, the `MCP catalogue cost:` line, one `warn` per
   refusal, and the list of published entries with no `.desc()`. A tool missing from it is missing everywhere.
8. **Connect once per app** — `claude mcp add --transport http <name> <issuer>/mcp`; a second entry for the same
   server with a pre-registered client tests a registration mode, it does not add anything a user needs.

## Choosing What To Open

One rule: **an endpoint is open to an agent when the same person could do the same thing from the page, under
the same guards.** What stays closed is closed because no agent has a reason to call it, not because of who may
— and that is the only thing `mcp: false` says.

| Endpoint | Decision |
|---|---|
| Domain read slices (`inOrg`, `inProject`, `inSelf`, `byStatuses`) | Open. A named slice publishes only when it declares its **own** `guards`; the `slice()` map reaches the root slice and the generated CRUD, never a named slice. A search slice only on data that may be enumerated. |
| The root slice and generated CRUD | Published by default; `root:` is `Admin`, so a user token never lists it. Take the cost line first: `mcp: { cru: false }` keeps the reads and drops the writes of a model whose write entries are most of its bytes; `mcp: false` for an internal or sensitive model. |
| Domain mutations (`startTask`, `completeTicket`) | Open when a person would ask an agent to do it for them; a resource guard is mandatory. An act that cannot be undone — signing, paying, sending, removing — either stays off or says so in its `.desc()`: MCP has no approval card. |
| Steps of a UI state machine (`requestPhoneCodeForSignin`, `setPasswordInPrepareUser`, a prepare-user flow) | `mcp: false`. Perfectly guarded, and only ever called by mistake. |
| Authentication, SSO, and the OAuth protocol endpoints | Already `mcp: false` where they are declared. |
| File upload, an `Any` / `Upload` return, a required `Any` argument, `pubsub` / `message`, `light<Model>` | Refused by the framework; nothing to write. |
| Admin-only endpoints | Leave the `Admin` guard; an account-scope guard hides the entry from every caller it refuses. |
| An act only a person may take (signing, paying, sending to a customer) | `guards: [Every, Person]` refuses every agent and, because `Person` declares `static agents = false`, takes the entry out of the catalogue document — no `mcp: false` needed, the HTTP route untouched. When a person and a model may both call but not to the same effect, keep the guards and take `.with(AgentCall)` to narrow what the call sets in motion. |

- **Scope is what makes hiding possible.** `static scope: "account"` (a role check) is evaluated with no arguments
  and filters the listing per caller; `"resource"` (`Can<Verb><Model>`, ownership) needs `context.getArg()`, stays
  listed, and stops the call. Marking a resource guard `"account"` would make the listing lie — the marker has no
  default for that reason. An `"account"` guard that throws at listing time reached for arguments it does not
  have: the entry is hidden from every caller and the guard is named once in the log as mismarked.
- **Identity comes from the internal args** (`.with(Self)`, `.with(Account)`, `.with(Me)`), never from an id the
  client sent, and the service re-checks ownership behind the guard.
- **An admin who signs in on the consent page mints an admin token.** A connector created under an admin account
  passes `Admin` guards; treat that as an operational decision, and read the request's subject type when in doubt.
- **Return what answers the question.** A count-or-summary endpoint taking an id beats a document; a nullable model
  return publishes no `outputSchema`, so prefer a non-null return plus an `Err`. Bulky page-only fields are
  `field.visual`. Narrow a list with a named filter slice, never with the root list's raw `query`.

## Writing `instructions`

`*.abstract.md` never reaches an MCP client, and `<Agent.Guide>` only through an MCP App's view, from inside the app's
element, beside the tools it explains. Exactly these texts reach every client: `instructions`, every published entry's
`.desc()`, and a page's `.prompt()` and `.app()` descriptions. All are English, whatever the users speak
— the reader is a model, and the catalogue is built once in one `language` and cached by clients.

- **`instructions` is the workflow.** Five to eight sentences, in this order: what the app is and what its nouns
  mean; **which tool to call first** and which ids the rest take; how a name becomes an id; what a write confirms
  before it runs and which writes cannot be undone; what this server does *not* do and where that is done instead.

  ```ts
  instructions: [
    "Operations tools for a back-office that runs consulting projects.",
    "An org is one company; a project belongs to an org; a ticket is one unit of work on a project.",
    "Start from orgInSelf, then projectInOrg and ticketInProject; every other tool takes the ids those return.",
    "Prefer ticketStatusInProject for 'how is it going' and ticketInProject only when the user asks for detail.",
    "createTicket, startTicket and completeTicket write on the caller's behalf: confirm the project and title first.",
    "Nothing here signs, invoices or uploads a file; those are deliberate acts on the record's own page.",
  ].join(" "),
  ```
- **`.desc()` is the reason to pick one tool** — what it returns and when to use it, two clauses. An id argument's
  `.desc()` names the tool that returns it (`From projectInOrg`). The generated CRUD borrows the model's `.of()`
  label and `.desc()`, which is the only text those entries can carry.
- **A page prompt is a workflow the user invokes** as a slash command, not one the model chooses — a weekly
  report, an onboarding check. Its instruction is the `.prompt()` description alone and its attachments are what
  the screen fetched, masked by their return models — so to change what a prompt hands the model, change what the
  screen loads, and keep the description to the ask.
- **An app is a tool the model picks**, like a read endpoint: its description says what the component shows and for
  which arguments (`Show one ticket with its status and assignee.`), and the model reads the briefing of what its load
  fetched whether or not the host draws the view.

## Verifying An App

- `akan verify <app>`, then the boot log above.
- The lib's own suites run wherever it is mounted: the OAuth signal test (metadata, registration, both `authorize`
  redirects, code exchange, `/mcp` with the minted token and the refusal of a first-party or forged one, refresh
  rotation) and the refresh-session and option unit tests.
- **One exposure test per app**, in `srvkit/mcpExposure.signal.test.ts`, since it spans every module: list
  `tools/list` with a user token and pin the names with `toEqual`, and assert the curated and admin-only ones with
  `not.toContain`. Exposure is derived from the guards, so a guard change fails this test first — which is the point.
  The framework's own pattern is `pkgs/akanjs/server/mcp/mcp.integration.test.ts`.
- Live: connect a client, consent, call a tool, `claude mcp logout`, authenticate again. `AKAN_PUBLIC_LOG_LEVEL=debug`
  prints one `OAuth token request grant_type=… client_id=…` line per token call; two refreshes in the same second
  both answering 200 is the grace window working, not a fault.
