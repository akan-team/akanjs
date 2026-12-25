# Testing

- Source: /cheatsheet/dev/test
- Mirror: /llms/pages/cheatsheet/dev/test.md
- Section: cheatsheet
- Category: Development
- Priority: P2

## Headings

- Testing (#overview)
- Spec File: Building Fixtures (#helper)
- Test File: Writing Assertions (#test-file)
- Outside Services (#outside-services)
- Components And Stores (#components)
- What To Test (#targets)
- Command (#command)
- Tips (#tips)

## Content

### Testing

In an Akan app, start testing from signals. A signal test checks the real business flow through the generated `fetch` before you spend time on UI details.

Words used on this page

Term

- signal test: A test that calls your endpoints through the generated `fetch`, against a real test server.

- fixture: A reusable function that prepares what a test needs, such as a record or a signed-in user.

- agent: A test user bundled with a `fetch` that is already signed in as that user.

Always two files

A signal suite is always two files, and the split is not a matter of taste:

Fixtures

Reusable fixtures built on `sampleOf(cnst.XInput)`, each with a declared return type and no assertions. Other modules import from it.

Assertions

`describe("<Model> Signal")`, `let` fixtures at describe scope, one `beforeAll`, and `it` blocks in story order.

**Both files sit beside the module they cover.** For example, `lib/article/` holds `article.signal.spec.ts` and `article.signal.test.ts`.

**One fetch reaches the whole flow.** Signup, permission, validation and state transitions are all checked through it.

Steps

Build fixtures in the spec file.

Write the assertions in the test file.

Run them with `akan test`.

### Spec File: Building Fixtures

A spec file builds agents and sample data. The `fetch` it hands back is flat, so a call reads `agent.fetch.createArticle(...)`, never a namespace per model.

akanjs/test helper

- getOrSetupSignalTestFetch: Returns the test server's signed-out `fetch`, starting the server on the first call.

- sampleOf: Fills every field of a constant class with a sample value, using the field's default when set. — Example: `sampleOf(cnst.ArticleInput)`

- sample: Makes one random value at a time, such as an email or a string of a given length. — Example: `sample.email() · sample.string({ length: 10 })`

- getServedMcpCatalogue: What the test server's `/mcp` lists a guest or the `as` account; `ui: true` lists what an MCP Apps host sees. — Example: `(await getServedMcpCatalogue({ as: owner })).tools`

- until: Polls a read until it returns something other than `undefined`, `null` or `false`, and returns that value; it fails after `timeoutMs` (5,000 by default). — Example: `await until(async () => (await fetch.job(jobId)).status === "done", 30_000)`

- joined: Subscribes to a room and waits until the server accepts it, so the next publish is heard. Returns what leaves it. — Example: `await joined((policy) => fetch.subscribeChat(roomId, onChat, policy))`

- getLiveService: The test server's instance of a service by its refName, the one endpoints and jobs reach; import its type with `import type`, so nothing loads before the server boots. — Example: `await getLiveService<TaskService>("task").countStale()`

- runInternal: Runs one cron, interval, timeout, init or destroy job of a module's internal now and resolves once it is done, whatever its `serverMode` or `operationMode`. — Example: `await runInternal("task", "expireStale")`

- getScheduledJobs: Each internal job as `{ refName, key, type, scheduled, skipReason? }`: whether this server schedules it, and why not. — Example: `getScheduledJobs().find(({ key }) => key === "expireStale")?.scheduled`

- stubOutbound: Answers the server's `fetch` to an outside host with your reply instead of a refusal. Returns its remover. — Example: `stubOutbound("api.example.com", () => Response.json({ ok: true }))`

- outboundCalls: Every connection to an outside host the server tried in this file, refused or stubbed: `{ host, url, via, stubbed }`.

- configureSignalTest: Changes the test server's settings, covered in the Test File section below.

- configureTestEnv: A test with no test server that reads `getEnv()` gets the target's `testing` env, put back after the file. — Example: `configureTestEnv()`

1. Agent types live in one place

Agent types are re-exported and re-typed only in `lib/user/user.signal.spec.ts`. It binds the shared agents to your app's `fetch`:

**apps/myapp/lib/user/user.signal.spec.ts**

```ts
import * as sharedUserSpec from "@libs/shared/lib/user/user.signal.spec";

import type { fetch as appFetch } from "../useServer";

type AppFetch = typeof appFetch;

export type UserAgent = sharedUserSpec.UserAgent<AppFetch>;
export type AdminAgent = sharedUserSpec.AdminAgent<AppFetch>;

export const getUserAgentWithPhone = async (): Promise<UserAgent> =>
  await sharedUserSpec.getUserAgentWithPhone<AppFetch>();

export const getUserAgentWithPassword = async (): Promise<UserAgent> =>
  await sharedUserSpec.getUserAgentWithPassword<AppFetch>();
```

**Import agent types from here only.** Other specs and tests import `UserAgent` and `AdminAgent` from `../user/user.signal.spec`, not from the lib that owns them.

**An agent is a signed-up user with a signed-in fetch.** `getUserAgentWithPhone` returns `{ user, fetch, accessToken, userInput }`, and `getUserAgentWithPassword` does the same with an email and password.

**Two users in one file? Call `getUserAgentWithPassword()` twice.** Each call signs up a new random email, while a second `getUserAgentWithPhone()` reuses the same phone number and fails.

2. The model's fixtures

A model's spec builds on those agents. Every fixture declares its return type:

**apps/myapp/lib/article/article.signal.spec.ts**

```ts
import { getOrSetupSignalTestFetch, sampleOf } from "akanjs/test";

import * as cnst from "../cnst";
import type { fetch as appFetch } from "../useServer";
import { getUserAgentWithPhone, type UserAgent } from "../user/user.signal.spec";

type AppFetch = typeof appFetch;

export const getWriterAgent = async (): Promise<UserAgent> =>
  await getUserAgentWithPhone();

export const getGuestFetch = async (): Promise<AppFetch> =>
  await getOrSetupSignalTestFetch<AppFetch>();

export const createDraftArticle = async (agent: UserAgent): Promise<cnst.Article> => {
  const articleInput = sampleOf(cnst.ArticleInput);
  return await agent.fetch.createArticle({ ...articleInput, status: "draft" });
};
```

**Override only what the test is about.** Spread `sampleOf(...)` and change one field, like `status: "draft"`.

**The guest fetch is signed out.** `getOrSetupSignalTestFetch()` returns the plain `fetch`, which is how a test plays a visitor.

### Test File: Writing Assertions

The test file carries every assertion. Fixtures are `let` bindings at describe scope, so each `it` picks up where the previous one left off:

**apps/myapp/lib/article/article.signal.test.ts**

```ts
import { beforeAll, describe, expect, it } from "bun:test";

import type * as cnst from "../cnst";
import type { UserAgent } from "../user/user.signal.spec";
import * as articleSpec from "./article.signal.spec";

describe("Article Signal", () => {
  let writerAgent: UserAgent;
  let article: cnst.Article;

  beforeAll(async () => {
    writerAgent = await articleSpec.getWriterAgent();
  });

  it("creates a draft", async () => {
    article = await articleSpec.createDraftArticle(writerAgent);
    expect(article.status).toBe("draft");
  });

  it("publishes the draft", async () => {
    article = await writerAgent.fetch.publishArticle(article.id);
    expect(article.status).toBe("published");
  });

  it("refuses to publish for anyone but the owner", async () => {
    const guestFetch = await articleSpec.getGuestFetch();
    await expect(guestFetch.publishArticle(article.id)).rejects.toThrow();
  });
});
```

**One `beforeAll` prepares the cast.** Agents are created once and shared by every `it`.

**`it` blocks run in story order.** Create, then publish, then try what must be refused.

**A refusal is `await expect(p).rejects.toThrow()`.** When a guard refuses the call, the `fetch` promise rejects.

**Each test file starts on an empty database.** Files get their own test server, so they never see each other's data.

Changing the test server

The test server uses an in-memory SQLite database by default. It keeps requests apart as a file does: a read beside an open transaction sees the last commit.

For that, each transaction first copies the database, about 0.02 ms at test size and 2.5 ms at 50 MB, so a test that loads tens of megabytes should use `tempFile`. To change a setting, call `configureSignalTest` at the top of the test file:

**apps/myapp/lib/article/article.signal.test.ts**

```ts
import { configureSignalTest } from "akanjs/test";

configureSignalTest({ storage: "tempFile" });
```

- storage ("memory" | "tempFile", default "memory"): `tempFile` keeps SQLite in a temporary file instead of memory, deleted after the run.

- port (number, default 24080 + worker id): The port the test server listens on; 1,000 higher when another process holds it.

- enableModules (string[], default []): Modules to mount whatever their `serve()` says with `enabled` or `operationMode`, with the gated modules they depend on. `"@edge"` names every module that lists that mode.

- holdJobs (boolean, default false): Keeps cron, interval and timeout jobs from running by themselves; `runInternal` runs one.

- env (Record<string, unknown>, default {}): Server options laid over `env.server.testing.ts`, kept as written: what this file needs and that env does not name.

**Call it before any fixture runs.** Once the test server has started, `configureSignalTest` throws.

### Outside Services

A signal test runs in a sandbox. Every secret-named value in `env.server.testing.ts` and the process env becomes a stand-in made for the run, and the server reaches no host but its own: a `fetch`, `node:http`, `node:https` or socket call to an outside host fails where it was made. Stub the host a provider calls.

**apps/myapp/lib/order/order.signal.test.ts**

```ts
import { outboundCalls, stubOutbound } from "akanjs/test";

stubOutbound("api.payments.example", async (request) => Response.json({ id: "pay_1", ok: true }));

it("refunds through the provider", async () => {
  await admin.fetch.refundOrder(order.id);
  expect(outboundCalls().filter(({ host }) => host === "api.payments.example")).toHaveLength(1);
});
```

- A stub answers `fetch` only. — A client on `node:http` or a raw socket is refused whatever you stub, so replace that adaptor, or run the file with `--live`.

- `--live` turns the sandbox off. — `akan test <target> --live` boots on the real testing env and lets every connection out, as before 4.0. Keep it for a check you run by hand against a real provider.

- `AKAN_TEST_INTERLEAVE=1` finds what two callers break. — Set it before `akan test`, and every database, cache and queue statement lets the other callers go first, as one that crosses a network does. A read and a write that belong together then fail here, not in production. A test that reads work still running in the background fails too: wait for it with `until`.

- Localhost stays open. — So do this machine's own interface addresses and the hosts of `AKAN_TEST_REDIS_URL` and `AKAN_TEST_POSTGRES_URL`. A private key is swapped for a fresh key of its kind, so a client that parses it at boot still starts.

- A test gives its own fixtures. — A password the test also types, kept in `env.server.testing.ts`, is swapped like any other, so signing in with it fails. Give it with `configureSignalTest({ env })`, as the shared library's root admin spec does.

### Components And Stores

Name a test `*.ui.test.tsx` to draw a component with your app's store and texts, and answer its endpoints yourself. No server starts and nothing reaches a network.

What

- Component: A `*.ui.test.tsx` beside it, with `mount` from `akanjs/test/ui`.

- Store action: The same file and `mount(null, { answers })`, then `await st.do.startTask(id)` and `st.get()`.

- Page: `akan preview <app> <path>`: a page needs its server, and only a browser knows its layout.

The page is drawn on happy-dom. Install it once, in the workspace root:

**Terminal**

```bash
bun add -d @happy-dom/global-registrator
```

**apps/myapp/lib/task/Task.Util.ui.test.tsx**

```ts
import { expect, test } from "bun:test";
import { mount } from "akanjs/test/ui";
import { Err } from "../dict";
import * as Task from "./Task.Util";

test("a task that cannot start says why", async () => {
  const screen = await mount(<Task.Start taskId="t1" />, {
    answers: {
      startTask: () => {
        throw new Err("task.error.cannotStartFromNonTodo");
      },
    },
  });
  await screen.press(screen.byRole("button", "Start"));

  expect(screen.messages()).toEqual(["Task can only start from todo status"]);
  expect(screen.calls("startTask")).toEqual([["t1"]]);
});
```

What mount takes

- answers ({ [endpoint]: value | (...args) => value }): What each endpoint answers; a function may throw an `Err`. A call you did not name fails the test by name.

- state (object): Store state to start from, over the store's own start.

- lang (string): Default: the app's `i18n.defaultLocale`.

- path (string, default /): The address, without its locale, such as `/task?status=todo`.

What the screen does

Method

- byRole, allByRole, byText: Find as a person does, by role and name. A miss lists what is on the screen.

- press, type, key: Act, and wait until React and the answers have come to rest.

- messages(), calls(name): The toasts shown now, and the arguments of each call an endpoint got.

- waitFor(read), settle(): Wait for something on a timer, and draw what a fake clock or a held answer has changed.

- rerender(node), unmount(): Draw again with other props, or take it away early. After each test that happens by itself.

Each test starts with a clean page, store, session and storage; a value a module keeps in its own variable stays. An answer built with `sampleOf(cnst.Task)` is sent as the server would send it. Layout, colours, animation and scrolling are not computed here.

### What To Test

A signal test file usually covers these five kinds of behaviour:

Kind

Examples

- Happy path: Create, update, publish, archive.

- Permission: A guest cannot publish, the owner can edit, an admin can remove.

- Validation: Missing title, invalid date, duplicated `accountId`.

- State transition: `draft` to `published`, `pending` to `approved`.

- External dependency: File upload, payment callback, message publish.

### Command

Run tests from the workspace root with `akan test`. It prepares the target, then runs `bun test --isolate` inside it:

**Terminal**

```bash
akan test myapp
akan test myapp lib/user/user.signal.test.ts
akan test myapp --write false
akan test shared
```

- <target> (app | lib | pkg): The app, library or package to test, such as `myapp` or `shared`.

- [files] (string): Comma-separated files or folders inside the target, from the target or the workspace root. Default: every test.

- --write (boolean, default true): `false` skips writing generated code before an app's tests run.

- --live (boolean, default false): Signal tests boot on the real `env.server.testing.ts` and may reach outside hosts: no sandbox.

Running in another database mode

A signal suite runs in `single` mode. To run it in `multiple` or `cluster`, name the mode and the services it needs:

**Terminal**

```bash
akan dbup --mode cluster
AKAN_TEST_DATABASE_MODE=cluster \
  AKAN_TEST_REDIS_URL=redis://localhost:6379 \
  AKAN_TEST_POSTGRES_URL=postgres://akan:akan@localhost:5432/akan \
  akan test myapp
```

**`multiple` needs `AKAN_TEST_REDIS_URL`, `cluster` also `AKAN_TEST_POSTGRES_URL`.** Each test file starts on an emptied Redis database and a Postgres schema of its own, dropped afterwards.

**The Postgres user must be able to create schemas and roles.** The one `akan dbup --mode cluster` starts can.

**Only `AKAN_TEST_DATABASE_MODE` picks the mode.** An `AKAN_DATABASE_MODE` left in your shell does not reach the suite.

Which command to use

Signal tests — apps · libs

Package tests — pkgs

- Use

  - akan test <target>: Run from the workspace root. It passes `--isolate` for you.

  - bun test --isolate: Fine inside a package directory, but a signal test cannot find its app this way.

- Never

  - bun test: Without `--isolate`, test files share one global object and break each other.

Works

Does not work

**`Signal test target is not configured.`** means a signal test ran without `akan test`. Run it again through `akan test <app-or-lib>`.

**Never run plain `bun test`.** Without `--isolate`, every test file shares one global object and dozens of tests fail from cross-file state pollution. `bunfig.toml`'s `[test] isolate` is not honored, and running it from the workspace root also breaks subprocess stdio pipes.

### Tips

**Create data through signals when possible.** The test then follows the same rules as the app.

**Keep the spec free of assertions.** A fixture that asserts fails somebody else's suite, for a reason their file does not show.

**Test one important behaviour per `it` block.** A failure then names exactly what broke.

## Agent Notes

- Prefer the linked source docs for human-facing UI details and this Markdown mirror for agent context.
- Use this page as a task recipe, then verify with the relevant lint, test, or build command.

