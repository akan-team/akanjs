import { describe, expect, test } from "bun:test";
import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";
import { tempDirs, writeText as write } from "../test/testHelpers";
import { BackgroundPage } from "./backgroundPage";
import { BackgroundPageBuilder } from "./backgroundPageBuilder";
import { BackgroundSource } from "./backgroundSource";
import { BuildTarget } from "./buildTarget";
import { CsrBundle } from "./csrBundle";

const makeTempRoot = tempDirs("akan-background-");
const akanjsRoot = path.resolve(import.meta.dir, "../../../akanjs");
const paths = { compilerOptions: { paths: { "@apps/*": ["./apps/*"] } } };

const appWith = async (files: Record<string, string>, barrelImports: string[] = []) => {
  const root = await makeTempRoot();
  const appDir = path.join(root, "apps/demo");
  await write(path.join(root, "tsconfig.json"), JSON.stringify(paths));
  await mkdir(path.join(root, "node_modules"), { recursive: true });
  await symlink(akanjsRoot, path.join(root, "node_modules", "akanjs"));
  for (const [name, text] of Object.entries(files)) await write(path.join(appDir, name), text);
  const logs: string[] = [];
  const app = {
    name: "demo",
    cwdPath: appDir,
    dist: { cwdPath: path.join(root, "dist/apps/demo") },
    workspace: { workspaceRoot: root },
    getConfig: async () => ({ barrelImports }),
    getTsConfig: async () => paths,
    getPublicEnv: () => ({}),
    log: (line: string) => logs.push(line),
  };
  const target = BuildTarget.production(app as never);
  const builder = new BackgroundPageBuilder(app as never, target);
  return { app, logs, dir: builder.outputDir, build: async () => await builder.build(CsrBundle.options(target)) };
};

const source = (handlers: string, head = "") =>
  `import { background } from "akanjs/client";\n${head}\nexport default background(${handlers});\n`;

const handlersOf = async (text: string) => {
  const { app } = await appWith({ "background.ts": text });
  return (await BackgroundSource.of(app))?.handlers;
};

describe("BackgroundSource", () => {
  test("reads the handlers' names as they are written", async () => {
    expect(await handlersOf(source("{ push: async () => undefined, async transfer() {} }"))).toEqual([
      "push",
      "transfer",
    ]);
  });

  test("names what it cannot read", async () => {
    await expect(handlersOf(source("{ pushed: () => undefined }"))).rejects.toThrow("`pushed` is no handler");
    await expect(handlersOf(source("{ ...others }", "const others = {};"))).rejects.toThrow(
      "`...others` is no handler",
    );
    await expect(handlersOf("export const push = () => undefined;\n")).rejects.toThrow("export default background(");
  });
});

describe("BackgroundSource of a schedule", () => {
  const listed = async (schedule: string) => {
    const { app } = await appWith({ "background.ts": source(`{ schedule: ${schedule} }`) });
    return (await BackgroundSource.of(app))?.listed;
  };

  test("reads each name's time in minutes, and what waits for a charger", async () => {
    const run = "run: async () => undefined";
    expect(
      await listed(
        `{ news: { every: "15m", ${run} }, "read-ahead": { every: "6h", charging: false, ${run} }, tidy: { every: "1d", charging: true, ${run} } }`,
      ),
    ).toEqual({
      handlers: ["schedule"],
      schedule: { news: { every: 15 }, "read-ahead": { every: 360 }, tidy: { every: 1440, charging: true } },
    });
  });

  test("refuses a time no phone keeps, and what is not written out", async () => {
    await expect(listed('{ news: { every: "5m", run } }')).rejects.toThrow(
      '`every` of `news` is written as "15m" or more',
    );
    await expect(listed("{ news: { every: often, run } }")).rejects.toThrow("`every` of `news`");
    await expect(listed('{ news: { every: "1h", charging: isBig, run } }')).rejects.toThrow("`charging` of `news`");
    await expect(listed("{ ...others }")).rejects.toThrow("`...others` is not");
    await expect(listed("jobs")).rejects.toThrow("`schedule` is written out");
  });
});

describe("BackgroundPageBuilder", () => {
  test("puts background.ts into one page, with its handlers beside it", async () => {
    const { build, dir, logs } = await appWith({
      "background.ts": source(
        `{ push: ({ data }) => label(data) }`,
        `const label = (data: Record<string, unknown>) => data.kind === "handled-in-the-page";`,
      ),
    });
    await build();
    const html = await Bun.file(path.join(dir, BackgroundPage.page)).text();
    expect(html).toContain("handled-in-the-page");
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(await Bun.file(path.join(dir, BackgroundPage.handlers)).json()).toEqual({ handlers: ["push"] });
    expect(logs).toEqual([expect.stringMatching(/^background\.ts: push in a page of \d+ KB$/)]);
  });

  test("refuses a store or a component, and says how it got there", async () => {
    const { build } = await appWith({
      "background.ts": source("{ push: () => unread() }", `import { unread } from "./webkit/unread";`),
      "webkit/unread.ts": `import { UserStore } from "../lib/user/user.store";\nexport const unread = () => !!UserStore;\n`,
      "lib/user/user.store.ts": "export class UserStore {}\n",
    });
    await expect(build()).rejects.toThrow(
      /no component and no store:[^]*background\.ts\n[^]*unread\.ts\n[^]*user\.store\.ts/,
    );
  });

  test("the app's fetch comes without its store, which its client barrel holds too", async () => {
    const { build, dir } = await appWith(
      {
        "background.ts": source(
          "{ push: async () => await fetch.countUnread() }",
          `import { fetch } from "@apps/demo/client";`,
        ),
        "client.ts": `export { usePage } from "./lib/usePage";\nexport { fetch } from "./lib/useClient";\nexport { st } from "./lib/st";\nexport { User } from "./lib/user/User.Unit";\n`,
        "lib/usePage.ts": "export const usePage = () => undefined;\n",
        "lib/useClient.ts": `export const fetch = { countUnread: async () => { console.info("asked-the-server"); } };\n`,
        "lib/st.ts": `export { UserStore as st } from "./user/user.store";\n`,
        "lib/user/user.store.ts": "export class UserStore {}\n",
        "lib/user/User.Unit.tsx": "export const User = () => null;\n",
      },
      ["@apps/demo/client"],
    );
    await build();
    expect(await Bun.file(path.join(dir, BackgroundPage.page)).text()).toContain("asked-the-server");
  });

  test("an app without background.ts has no page, also after it had one", async () => {
    const { build, dir } = await appWith({});
    await write(path.join(dir, BackgroundPage.page), "old");
    expect(await build()).toBeNull();
    expect(await Bun.file(path.join(dir, BackgroundPage.page)).exists()).toBe(false);
  });
});
