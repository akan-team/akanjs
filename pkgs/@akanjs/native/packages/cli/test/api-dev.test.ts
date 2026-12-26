import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dev } from "../src/api.ts";
import { BOOLEAN_FLAGS, buildOptionsFromArgs } from "../src/commands/build.ts";
import { devOptionsFromArgs } from "../src/commands/dev.ts";
import type { AkanNativeError } from "../src/lib/api-task.ts";
import { parseArgs } from "../src/lib/args.ts";
import type { LogEvent } from "../src/lib/log.ts";
import { withLogSink } from "../src/lib/log.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-dev-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const CONFIG = join(import.meta.dir, "..", "src", "config.ts");
const page = (text: string) => `<!doctype html><html><head></head><body>${text}</body></html>`;

function app(name: string): string {
  const dir = join(root, name);
  mkdirSync(join(dir, "web"), { recursive: true });
  writeFileSync(join(dir, "web", "index.html"), page("first"));
  writeFileSync(
    join(dir, "akan-native.config.ts"),
    `import { defineConfig } from ${JSON.stringify(CONFIG)};
export default defineConfig({ app: { id: "com.akanjs.devsession", name: "DevSession", version: "1.0.0" }, web: { dir: "web" } });
`,
  );
  return dir;
}

const webConfig = { app: { id: "com.akanjs.devsession", name: "DevSession", version: "1.0.0" }, web: { dir: "web" } };

async function until(check: () => boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await Bun.sleep(50);
  }
}

const changesIn = (events: LogEvent[]) =>
  events.filter(({ level, message }) => level === "step" && message.startsWith("changed: ")).map((e) => e.message);

describe("akan-native dev as a command line over api.dev", () => {
  test("flags become dev options: --upstream implies hmr, --avd is the android device, --lan only with hmr", async () => {
    const dir = app("flags");
    const options = async (argv: string[]) => {
      const args = parseArgs([...argv, "--app", dir], [...BOOLEAN_FLAGS, "hmr", "lan"]);
      const build = await withLogSink(undefined, () =>
        buildOptionsFromArgs(args, { mode: "development", profile: "debug" }),
      );
      return devOptionsFromArgs(args, build);
    };
    const live = await options(["web", "--port", "5000", "--lan", "--start", "/a"]);
    expect(live).toMatchObject({
      platform: "web",
      hmr: false,
      port: 5000,
      startPath: "/a",
      watch: true,
      envTypes: true,
    });
    expect(live.lan).toBeUndefined();
    expect(live.onServerLine).toBeUndefined();

    const gateway = await options(["android", "--upstream", "http://127.0.0.1:9", "--avd", "Pixel", "--lan"]);
    expect(gateway).toMatchObject({ hmr: true, upstream: "http://127.0.0.1:9", device: "Pixel", lan: true });
    expect(typeof gateway.onServerLine).toBe("function");
    expect((await options(["ios", "--hmr", "--device", "--headless"])).ios).toMatchObject({ device: true });
    expect(await options(["ios", "--hmr", "--headless"])).toMatchObject({ headless: true, hmr: true });
    expect((await gateway.reloadConfig?.())?.app.id).toBe("com.akanjs.devsession");
  });
});

describe("api.dev without hmr", () => {
  test("web: serves the build; update() and a change outside web.dir rebuild it", async () => {
    const dir = app("live-web");
    const events: LogEvent[] = [];
    const built: string[] = [];
    const session = await dev({
      appDir: dir,
      config: webConfig,
      platform: "web",
      skipWebBuild: true,
      envFiles: false,
      hmr: false,
      port: 0,
      watch: true,
      onBuilt: (result) => built.push(result.platform),
      log: (event) => events.push(event),
    });
    try {
      expect(built).toEqual(["web"]);
      expect(session.url).toStartWith("http://");
      expect(await (await fetch(session.url ?? "")).text()).toContain("first");

      writeFileSync(join(dir, "web", "index.html"), page("second"));
      await session.update();
      expect(await (await fetch(session.url ?? "")).text()).toContain("second");

      writeFileSync(join(dir, "web", "index.html"), page("third"));
      writeFileSync(join(dir, "notes.txt"), "changed");
      await until(() => events.some((e) => e.level === "ok" && e.message.startsWith("updated in")));
      expect(changesIn(events)).toEqual(["changed: notes.txt"]);
      expect(await (await fetch(session.url ?? "")).text()).toContain("third");

      rmSync(join(dir, "notes.txt"));
      await until(() => changesIn(events).length === 2);
      expect(changesIn(events)).toEqual(["changed: notes.txt", "changed: notes.txt"]);
    } finally {
      await session.stop();
    }
    expect(await session.exited).toBe(0);
  }, 30_000);

  test("what is saved while the first build runs rebuilds it, and what the build wrote does not", async () => {
    const dir = app("live-early");
    const saved = JSON.stringify(join(dir, "notes.txt"));
    writeFileSync(
      join(dir, "build.ts"),
      `import { existsSync, readFileSync, writeFileSync } from "node:fs";
await Bun.sleep(300);
const notes = existsSync(${saved}) ? readFileSync(${saved}, "utf8") : "none";
if (notes === "none") writeFileSync(${saved}, "saved");
writeFileSync("web/index.html", ${JSON.stringify(page("notes: ?"))}.replace("?", notes));
`,
    );
    const events: LogEvent[] = [];
    const session = await dev({
      appDir: dir,
      config: { ...webConfig, web: { dir: "web", build: "bun build.ts" } },
      platform: "web",
      envFiles: false,
      hmr: false,
      port: 0,
      watch: true,
      log: (event) => events.push(event),
    });
    try {
      expect(await (await fetch(session.url ?? "")).text()).toContain("notes: none");
      await until(() => events.some((e) => e.level === "ok" && e.message.startsWith("updated in")));
      expect(changesIn(events)).toEqual(["changed: notes.txt"]);
      expect(await (await fetch(session.url ?? "")).text()).toContain("notes: saved");
    } finally {
      await session.stop();
    }
  }, 30_000);

  test("an upstream needs the gateway", async () => {
    const error = (await dev({
      appDir: app("live-upstream"),
      config: webConfig,
      platform: "web",
      hmr: false,
      upstream: "http://127.0.0.1:9",
    }).catch((e) => e)) as AkanNativeError;
    expect(error.code).toBe("INTERNAL");
    expect(error.message).toContain("needs hmr");
  });
});

describe("api.dev with hmr", () => {
  test("web: a saved .env updates the page's env, another file does not", async () => {
    const dir = app("gateway-env");
    const events: LogEvent[] = [];
    const session = await dev({
      appDir: dir,
      config: webConfig,
      platform: "web",
      skipWebBuild: true,
      envFiles: false,
      upstream: "http://127.0.0.1:9",
      port: 0,
      watch: true,
      log: (event) => events.push(event),
    });
    try {
      writeFileSync(join(dir, "notes.txt"), "changed");
      writeFileSync(join(dir, "web", ".env"), "A=1");
      writeFileSync(join(dir, ".env"), "A=1");
      await until(() => events.some((e) => e.level === "ok" && e.message.startsWith("updated")));
      expect(changesIn(events)).toEqual(["changed: .env, rebuilding"]);
    } finally {
      await session.stop();
    }
  }, 30_000);

  test("web: the gateway proxies the upstream and serves init.js on localhost", async () => {
    const upstream = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response(page("upstream")) });
    const session = await dev({
      appDir: app("gateway-web"),
      config: webConfig,
      platform: "web",
      skipWebBuild: true,
      envFiles: false,
      upstream: `http://127.0.0.1:${upstream.port}`,
      port: 0,
      runtimeEnv: { AKAN_NATIVE_PUBLIC_FLAG: "on" },
    });
    try {
      expect(session.gateway).toStartWith("http://localhost:");
      expect(await (await fetch(session.gateway)).text()).toContain("upstream");
      expect(await (await fetch(`${session.gateway}/__akan_native/init.js`)).text()).toContain("PUBLIC_FLAG");
    } finally {
      await session.stop();
      upstream.stop(true);
    }
  }, 30_000);
});
