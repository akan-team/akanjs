---
name: akan-mcp
description: "Expose an app to MCP clients: what /mcp publishes from guards, mcp: false curation, option.setMcp settings, OAuth, refusals, page prompts and MCP Apps, and the exposure test."
---

<!-- akan:generated -->

# Akan MCP

Every app serves its signals as an MCP server on `POST /mcp`, mounted by default. **Exposure follows the guards**:
an endpoint with a real guard is published, one with none is refused, and so is a mutation guarded only by
`Public`. There is no per-endpoint opt-in.

## Curation is not authorization

- `mcp: false` on an endpoint, or a `slice()` `mcp` map mirroring `guards`, keeps a perfectly guarded step (a UI
  state-machine step a model would only call by mistake) off the shelf. It is an opt-out; everything else still
  publishes. `mcp: "agent"` keeps an entry off `/mcp` but listed to `AgentToolsRole` and `agentService.loop`.
- `guards: [Every, Person]` reserves an act for a person; `.with(AgentCall)` narrows what an agent's call may do.
- A guard's `static scope` decides whether a listing can hide the entry: `"account"` guards are evaluated per
  caller, `"resource"` guards stay visible and stop the call.

## Settings

- `option.setMcp({ … })` in the app's `lib/option.ts`, never `main.ts`; `AKAN_MCP=false` takes the surface off.
- `JWT_SECRET` is required outside `local`.
- Every published entry needs a `.desc()`; model-facing text is English.
- A client branches on the code a failure carries
  (`_meta["akanjs/failure"]`, or a JSON-RPC error's `data.code`), never on its text.

## Pages for the host

- `page().prompt(name, description)` briefs a screen as an MCP prompt.
- `page().app(name, description, load)` publishes one component a host draws in the chat, as a read-only tool
  whose `load` may only query.

## Calling it from the server

- `plug(AgentToolsRole)` gives a service `listAs(account, { allow })` / `callAs(account, call)`: the same catalogue
  and refusals in-process plus the `mcp: "agent"` entries, batch servers included. Pass only an account the server resolved, never client input.
- `this.agentService.loop({ account | principal, allow, messages, approve, claim, untrusted, onMessage, meta, budget })`
  runs a model over those tools until it answers; `option.setAgentAccountResolver` resolves a stored `principal`
  before every round. Each round is metered as its own turn with `turn.loop` and `turn.meta`. With no `untrusted`,
  everything a tool returns counts as untrusted: a run with no `approve` then writes only before its first result,
  so pass `approve`, or `untrusted` to name the results that carry another party's text. `toolkits` holds named
  groups of `allow` back until the model calls `openToolkit`; `clientTools` (from `AgentClientTools` on an open page)
  parks a call as `awaiting { client: true }` for the page to run; `ask: true` lists `askUser`, which parks as
  `awaiting { question: true }`. Resume either with `answer: { id, result | error }`, never by appending a
  client's result to `messages`, and never take `messages` from a request: store what `onMessage` hands out.
- `remotes: this.remoteService.sources(account, [{ name, url, description }])` (`libs/shared`, `remote.enabled`) lets
  the loop call another server's `/mcp` as the user: each is a toolkit, tools read `<name>.<tool>`, a missing
  connection parks as `awaiting { connect: name }` for `<Remote.Util.Connect>`, and every remote result taints the run.
  Once connected, resume with the stored messages; when the user declines, resume with `answer: { id, error }`.

## Verify

- One exposure test per app in `srvkit/mcpExposure.signal.test.ts`: list the tools with a user token, pin the names
  with `toEqual`, and assert the curated and admin-only ones are absent. A guard change fails it first.
- Then `akan verify <app>` and the boot log.

Full detail: `get_guideline` with `mcpRule`, or `transportRule` for guards and rate limits.

## References

The full guidelines, split where each part fits one read; `akan guideline show <name>` prints the same text.

- `.agents/skills/akan-mcp/references/mcpRule-1.md` — Purpose · Exposure Rule · Keeping An Endpoint Off The Shelf — `mcp: false` · Configuration · Declaring Endpoints · …
- `.agents/skills/akan-mcp/references/mcpRule-2.md` — Authentication — The Authorization Server Is The Same Process · Fewer Tools Per Client — `shelves` And `search` · Page Prompts — `page().prompt()` · MCP Apps — One Component Of A Page, Drawn In The Chat · Progress Reporting · …
- `.agents/skills/akan-mcp/references/mcpRule-3.md` — A Server Agent Loop — `agentService.loop` · Calling Another Server — `remotes` · Rolling MCP Out To An App · Choosing What To Open
- `.agents/skills/akan-mcp/references/mcpRule-4.md` — Writing `instructions` · Verifying An App
