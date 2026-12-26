import { describe, expect, test } from "bun:test";
import path from "node:path";
import { TestFolders } from "../test/testFolders";
import { StartRefusal } from "./lifecycle/startRefusal";

const sentinel = "sentinel-7b1e44-value";
const refusal = `Object.assign(new Error("AKAN_DATABASE_MODE must be one of single"), { code: "invalidDatabaseMode", [Symbol.for("akan.error")]: true })`;
const servers = {
  refuses: `export const server = { start: async () => { throw ${refusal}; } };`,
  "has an env file that throws": `
    globalThis[Symbol.for("${StartRefusal.envFileKey}")] = "apps/shop/env/env.server.main.ts";
    if (!process.env.SHOP_TOKEN) throw new Error("SHOP_TOKEN is not set beside " + process.env.SHOP_OTHER);
    export const server = { start: async () => undefined };
  `,
  "has a bug": `export const server = { start: async () => { const shop = undefined; return shop.items; } };`,
  "is declared or set wrong": `export { server } from ${JSON.stringify(path.join(import.meta.dir, "refusedStart.fixture.ts"))};`,
};
const main = (options: object) => `
  import { AkanApp } from ${JSON.stringify(path.join(import.meta.dir, "akanApp.ts"))};
  const run = async () => {
    await new AkanApp(import.meta.dir + "/server.ts", ${JSON.stringify(options)}).start();
  };
  void run();
`;

interface StartOption {
  solo: boolean;
  until?: string;
  env?: Record<string, string>;
}
const start = async (kind: keyof typeof servers, { solo, until, env }: StartOption) => {
  const { dir, remove } = TestFolders.make("akan-start-refusal");
  try {
    await Bun.write(path.join(dir, "server.ts"), servers[kind]);
    await Bun.write(path.join(dir, "main.ts"), main({ solo, runtimeDir: path.join(dir, "runtime") }));
    const { SHOP_TOKEN: _token, REDIS_URI: _redis, ...inherited } = process.env;
    const proc = Bun.spawn([process.execPath, "main.ts"], {
      cwd: dir,
      env: {
        ...inherited,
        NODE_ENV: "production",
        PORT: "0",
        AKAN_PUBLIC_APP_NAME: "shop",
        AKAN_PUBLIC_ENV: "main",
        SHOP_OTHER: sentinel,
        ...env,
      },
      stdout: "pipe",
      stderr: "pipe",
    });
    let said = "";
    const collect = async (stream: ReadableStream<Uint8Array>) => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) {
        said += decoder.decode(chunk, { stream: true });
        if (until && said.includes(until)) proc.kill("SIGKILL");
      }
    };
    await Promise.all([collect(proc.stdout), collect(proc.stderr)]);
    return { code: await proc.exited, said: Bun.stripANSI(said) };
  } finally {
    await remove();
  }
};

describe.each([
  ["in one process", true],
  ["behind its gateway", false],
])("a server that does not start, %s", (_, solo) => {
  test("says what it refuses in one line and exits 1", async () => {
    const { code, said } = await start("refuses", { solo });

    expect(code).toBe(1);
    expect(said.match(/AKAN_DATABASE_MODE must be one of single/g)).toHaveLength(1);
    expect(said).not.toMatch(/^\s+at /m);
    expect(said).not.toContain("throw Object.assign");
    expect(said).not.toContain("restarting in");
  }, 30_000);

  test("names the env file that threw, and what for, and exits 1", async () => {
    const { code, said } = await start("has an env file that throws", { solo });

    expect(code).toBe(1);
    expect(said).toContain(
      "apps/shop/env/env.server.main.ts threw as it was loaded, so shop does not start in the main environment: SHOP_TOKEN is not set beside <SHOP_OTHER>\n",
    );
    expect(said).not.toContain(sentinel);
    expect(said).not.toMatch(/^\s+at /m);
  }, 30_000);

  test.each([
    ["REDIS_URI is not set", { AKAN_DATABASE_MODE: "multiple" }],
    ["Invalid AKAN_SEARCH_ENABLED value", { AKAN_SEARCH_ENABLED: "ture" }],
    ["openShop declares no guards", { AKAN_TEST_DECLARED: "no guards" }],
    ["GET /shop/open is declared more than once", { AKAN_TEST_DECLARED: "one path twice" }],
    ["Exec function is not set for restockShop", { AKAN_TEST_DECLARED: "a job with no exec" }],
  ])(
    "shows no stack and exits 1 where %s",
    async (reason, env) => {
      const { code, said } = await start("is declared or set wrong", {
        solo,
        until: "restarting in",
        env: { AKAN_PUBLIC_REPO_NAME: "shops", AKAN_PUBLIC_SERVE_DOMAIN: "example.com", ...env },
      });

      expect(said).toContain(reason);
      expect(said).not.toMatch(/^\s+at /m);
      expect(said).not.toContain("restarting in");
      expect(code).toBe(1);
    },
    30_000,
  );
});

describe("a server with a bug in its start", () => {
  test("shows the stack, in one process", async () => {
    const { code, said } = await start("has a bug", { solo: true });

    expect(code).toBe(1);
    expect(said).toContain("TypeError: undefined is not an object");
    expect(said).toMatch(/at start \(.*server\.ts:1:/);
  }, 30_000);

  test("shows the stack behind its gateway, which starts it again", async () => {
    const { said } = await start("has a bug", { solo: false, until: "restarting in" });

    expect(said).toContain("TypeError: undefined is not an object");
    expect(said).toMatch(/at start \(.*server\.ts:1:/);
  }, 30_000);
});
