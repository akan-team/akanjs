import { expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";

const dirsOf = (env: Record<string, string | undefined>) => ({
  data: env.AKAN_SQLITE_DIR ?? "",
  runtime: env.AKAN_RUNTIME_DIR ?? "",
});

const startsServer = async (env: Record<string, string> = {}) => {
  const { stdout } = Bun.spawn(
    [
      process.execPath,
      "-e",
      `const { TestServer } = await import(${JSON.stringify(path.join(import.meta.dir, "testServer.ts"))});
TestServer.initClient({ appName: "probe", repoName: "akanjs", serveDomain: "example.test", environment: "testing", operationMode: "local" });
console.log(JSON.stringify({ data: process.env.AKAN_SQLITE_DIR, runtime: process.env.AKAN_RUNTIME_DIR }));`,
    ],
    { env: { ...process.env, ...env }, stdout: "pipe", stderr: "inherit" },
  );
  return JSON.parse((await new Response(stdout).text()).trim().split("\n").at(-1) ?? "") as ReturnType<typeof dirsOf>;
};

test("keeps a data folder of its own", async () => {
  const mine = dirsOf(process.env);
  expect(existsSync(mine.data)).toBe(true);
  expect(mine.data).not.toBe(process.env.PROBE_DEVELOPER_DIR ?? "");
  expect(path.dirname(mine.runtime)).toBe(mine.data);
  writeFileSync(path.join(mine.data, "mine"), "");

  const child = await startsServer();
  expect(child.data).not.toBe(mine.data);
  expect(path.dirname(child.runtime)).toBe(child.data);
  expect(existsSync(child.data)).toBe(false);

  const chosen = path.join(mine.data, "chosen");
  const second = await startsServer({ AKAN_SQLITE_DIR: chosen });
  expect(second.data).toBe(chosen);
  expect(second.runtime.startsWith(mine.data)).toBe(false);
  expect(existsSync(path.join(mine.data, "mine"))).toBe(true);
  console.info(`DATA_DIR ${mine.data}`);
}, 20_000);
