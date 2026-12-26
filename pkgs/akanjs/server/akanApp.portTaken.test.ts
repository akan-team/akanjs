import { afterAll, describe, expect, test } from "bun:test";
import path from "node:path";
import { TestFolders } from "../test/testFolders";

const serverOf = (port: string) => `
  export const server = {
    start: async () => {
      if (process.env.AKAN_CHILD_SOCKET) return await new Promise(() => undefined);
      return Bun.serve({ port: Number(${port}), fetch: () => new Response("app") });
    },
  };
`;
const mainOf = (options: object) => `
  import { AkanApp } from ${JSON.stringify(path.join(import.meta.dir, "akanApp.ts"))};
  const run = async () => {
    await new AkanApp(import.meta.dir + "/server.ts", ${JSON.stringify(options)}).start();
  };
  void run();
`;

const startOn = async (taken: number, { solo, port = "process.env.PORT" }: { solo: boolean; port?: string }) => {
  const { dir, remove } = TestFolders.make("akan-port-taken");
  try {
    await Bun.write(path.join(dir, "server.ts"), serverOf(port));
    await Bun.write(path.join(dir, "main.ts"), mainOf({ solo, runtimeDir: path.join(dir, "runtime") }));
    const env = { ...process.env, NODE_ENV: "production", PORT: String(port === "process.env.PORT" ? taken : 8282) };
    const proc = Bun.spawn(["bun", "main.ts"], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
    return { code: await proc.exited, said: Bun.stripANSI(stdout + stderr) };
  } finally {
    await remove();
  }
};

describe("a built server whose port is taken", () => {
  const taken = Bun.serve({ port: 0, fetch: () => new Response("other") });
  afterAll(() => taken.stop(true));
  const line = `Port ${taken.port} is already in use, so this server did not start.`;

  test.each([
    ["in one process", true],
    ["behind its gateway", false],
  ])(
    "says so in a line and exits 1, %s",
    async (_, solo) => {
      const { code, said } = await startOn(Number(taken.port), { solo });

      expect(code).toBe(1);
      expect(said).toContain(line);
      expect(said).not.toContain("EADDRINUSE");
    },
    30_000,
  );

  test("leaves the error of another port that the app opens itself as it is", async () => {
    const { code, said } = await startOn(Number(taken.port), { solo: true, port: String(taken.port) });

    expect(code).toBe(1);
    expect(said).toContain("EADDRINUSE");
    expect(said).not.toContain("this server did not start");
  }, 30_000);
});
