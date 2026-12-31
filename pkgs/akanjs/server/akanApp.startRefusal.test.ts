import { afterAll, describe, expect, test } from "bun:test";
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
  /** Any free port without them. */
  options?: { port?: number };
  until?: string;
  env?: Record<string, string>;
}
const start = async (kind: keyof typeof servers, { solo, options = { port: 0 }, until, env }: StartOption) => {
  const { dir, remove } = TestFolders.make("akan-start-refusal");
  try {
    await Bun.write(path.join(dir, "server.ts"), servers[kind]);
    await Bun.write(path.join(dir, "main.ts"), main({ solo, runtimeDir: path.join(dir, "runtime"), ...options }));
    const { SHOP_TOKEN: _token, REDIS_URI: _redis, ...inherited } = process.env;
    const proc = Bun.spawn([process.execPath, "main.ts"], {
      cwd: dir,
      env: {
        ...inherited,
        NODE_ENV: "production",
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

describe("a server whose Redis cannot be reached", () => {
  const env = {
    AKAN_DATABASE_MODE: "multiple",
    REDIS_URI: `redis://shop:${sentinel}@127.0.0.1:1`,
    AKAN_PUBLIC_REPO_NAME: "shops",
    AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
  };
  const reason =
    "Redis cannot be reached at 127.0.0.1:1. Check REDIS_URI, and that Redis runs there and lets this server in: connect ECONNREFUSED 127.0.0.1:1";

  test("ends with where it looked and what to check, in one process", async () => {
    const { code, said } = await start("is declared or set wrong", { solo: true, env });

    expect(said.match(/Redis cannot be reached/g)).toHaveLength(1);
    expect(said.trimEnd().split("\n").at(-1)).toContain(reason);
    expect(said).not.toMatch(/^\s+at |Connection is closed/m);
    expect(said).not.toContain(sentinel);
    expect(code).toBe(1);
  }, 30_000);

  test("is told the same behind its gateway, which starts it again", async () => {
    const { said } = await start("is declared or set wrong", { solo: false, until: "restarting in", env });

    expect(said).toContain(reason);
    expect(said).toContain("restarting in");
    expect(said).not.toMatch(/^\s+at |Connection is closed/m);
    expect(said).not.toContain(sentinel);
  }, 30_000);
});

describe.each([
  ["in one process", true],
  ["behind its gateway", false],
])("a server whose password ends the address it is written in, %s", (_, solo) => {
  //* Answers a login alone: a start asks Redis before Postgres.
  const redis = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      data: (socket, bytes) => {
        for (const asked of bytes
          .toString()
          .split(/^\*\d+\r\n/m)
          .slice(1))
          socket.write(/\binfo\b/i.test(asked) ? "$9\r\nloading:0\r\n" : "+OK\r\n");
      },
    },
  });
  afterAll(() => redis.stop(true));
  //* In parts, as what is told may hold one alone.
  const passwords = [
    ["quagga", "/", "zorilla"],
    ["quagga", "#", "zorilla"],
    ["quagga", "%", "zorilla"],
  ];
  //* Read as an address of its own, on a port that nothing here listens on.
  const cutPasswords = [
    ["quagga", "@127.0.0.1:", "47119", "/", "zorilla"],
    ["47119", "/", "zorilla"],
    ["47119", "#", "zorilla"],
    ["47119", "?", "zorilla"],
  ];
  const shared = { AKAN_PUBLIC_REPO_NAME: "shops", AKAN_PUBLIC_SERVE_DOMAIN: "example.com" };
  const settings: [string, (password: string) => Record<string, string>][] = [
    ["REDIS_URI", (password) => ({ AKAN_DATABASE_MODE: "multiple", REDIS_URI: `redis://:${password}@127.0.0.1:1` })],
    [
      "POSTGRES_URL",
      (password) => ({
        AKAN_DATABASE_MODE: "cluster",
        POSTGRES_URL: `postgres://localhost:${password}@127.0.0.1:1/shop`,
        REDIS_URI: `redis://127.0.0.1:${redis.port}`,
      }),
    ],
  ];
  const kinds = settings.flatMap(([setting, envOf]) =>
    [...passwords, ...cutPasswords].map((parts) => [setting, parts.join(""), parts, envOf] as const),
  );

  test.each(kinds)(
    "is told how %s takes %s, and none of it",
    async (setting, password, parts, envOf) => {
      const env = { ...shared, ...envOf(password) };
      const { code, said } = await start("is declared or set wrong", { solo, until: "restarting in", env });

      for (const part of parts.filter((part) => /^\w{5}/.test(part))) expect(said).not.toContain(part);
      expect(said).toContain(`${setting} `);
      expect(said).toContain("percent-encoded");
      expect(said).not.toMatch(/^\s+at |Invalid URL|URI error/m);
      if (!passwords.includes(parts)) return;
      expect(said.match(new RegExp(`${setting} cannot be read as an address`, "g"))).toHaveLength(1);
      expect(said).not.toContain("restarting in");
      expect(code).toBe(1);
    },
    30_000,
  );
});

test.each([
  ["a password with @ and ,", "postgres://shop:quagga@okapi,zorilla@127.0.0.1:1/shop"],
  ["a password with @, and two hosts", "postgres://shop:quagga@okapi@127.0.0.1:1,127.0.0.1:2/shop"],
])(
  "a server is told no part of %s",
  async (_, url) => {
    using redis = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data: (socket, bytes) => {
          for (const asked of bytes
            .toString()
            .split(/^\*\d+\r\n/m)
            .slice(1))
            socket.write(/\binfo\b/i.test(asked) ? "$9\r\nloading:0\r\n" : "+OK\r\n");
        },
      },
    });
    const { said } = await start("is declared or set wrong", {
      solo: true,
      until: "restarting in",
      env: {
        AKAN_PUBLIC_REPO_NAME: "shops",
        AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
        AKAN_DATABASE_MODE: "cluster",
        POSTGRES_URL: url,
        REDIS_URI: `redis://127.0.0.1:${redis.port}`,
      },
    });
    expect(said).toContain("POSTGRES_URL");
    expect(said).not.toMatch(/quagga|okapi|zorilla/);
  },
  30_000,
);

describe.each([
  ["in one process", true],
  ["behind its gateway", false],
])("a server told to listen where nothing can, %s", (_, solo) => {
  test.each([
    ["70000", 'This server cannot listen on port "70000".'],
    ["-1", 'This server cannot listen on port "-1".'],
    ["80.5", 'This server cannot listen on port "80.5".'],
    ["http", 'This server cannot listen on port "http".'],
    ["0", "PORT=0 lets the system pick the port, and a page that calls its own server has to know it."],
  ])(
    "says at once what to set PORT=%s to",
    async (port, reason) => {
      const { code, said } = await start("has a bug", {
        solo,
        options: {},
        until: "restarting in",
        env: { PORT: port },
      });

      expect(said).toContain(
        `${reason} Set PORT, or \`port\` in main.ts, to a whole number from 1 to 65535; with neither it is 8282.`,
      );
      expect(said).not.toMatch(/^\s+at /m);
      expect(said).not.toContain("TypeError");
      expect(code).toBe(1);
    },
    30_000,
  );
});

describe("a base for the websocket ports of the replicas that is no port", () => {
  const env = { AKAN_WS_BASE_PORT: "70000" };

  test("is refused behind a gateway", async () => {
    const { code, said } = await start("has a bug", { solo: false, until: "restarting in", env });

    expect(said).toContain(
      'The replicas cannot take websockets on port "70000". Set AKAN_WS_BASE_PORT, or `wsBasePort` in main.ts, to a whole number from 1 to 65535, or leave it out.',
    );
    expect(said).not.toContain("TypeError");
    expect(code).toBe(1);
  }, 30_000);

  test("is nothing to a server in one process, which has none", async () => {
    const { said } = await start("has a bug", { solo: true, env });

    expect(said).toContain("TypeError");
    expect(said).not.toContain("websockets on port");
  }, 30_000);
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
