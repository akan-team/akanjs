import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { update } from "../src/commands/update.ts";

const root = mkdtempSync(join(tmpdir(), "akan-native-update-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const appDir = join(root, "app");
const updates = join(appDir, ".akan/native/updates");
mkdirSync(join(updates, "production/ios"), { recursive: true });
writeFileSync(join(appDir, "akan-native.config.ts"), "export default {};\n");
writeFileSync(join(updates, "production/ios/manifest.json"), '{ "sequence": 1 }\n');
writeFileSync(join(appDir, "signing.key"), "secret");
mkdirSync(join(appDir, ".akan/native/updates-private"));
writeFileSync(join(appDir, ".akan/native/updates-private/notes.txt"), "secret");

const serve = async () => {
  const child = Bun.spawn(
    [process.execPath, resolve(import.meta.dir, "../src/index.ts"), "update", "serve", "--app", appDir, "--port", "0"],
    { stdout: "pipe", stderr: "pipe" },
  );
  let said = "";
  for await (const chunk of child.stdout) {
    said += new TextDecoder().decode(chunk);
    const port = /http:\/\/localhost:(\d+)/.exec(said)?.[1];
    if (port)
      return {
        read: async (path: string) => {
          const res = await fetch(`http://127.0.0.1:${port}${path}`);
          return [res.status, await res.text(), res.headers.get("cache-control")];
        },
        [Symbol.asyncDispose]: async () => {
          child.kill();
          await child.exited;
        },
      };
  }
  throw new Error(`the server never named its port: ${said}${await new Response(child.stderr).text()}`);
};

describe("akan-native update", () => {
  test("serves the releases, never cached, and nothing outside their folder to the network it listens on", async () => {
    await using server = await serve();
    expect(await server.read("/production/ios/manifest.json")).toEqual([200, '{ "sequence": 1 }\n', "no-store"]);
    for (const path of [
      "/%2e%2e%2f%2e%2e%2f%2e%2e%2fsigning.key",
      "/production%2f..%2f..%2f..%2f..%2f..%2fsigning.key",
      "/..%2fupdates-private%2fnotes.txt",
      "/production",
      "/",
    ])
      expect([path, ...(await server.read(path))]).toEqual([path, 404, "not found", null]);
  }, 20_000);

  test.each([
    [["publish", "ios", "--revoke"], "--revoke needs a keyId"],
    [["publish", "ios", "--revoke", "--channel", "beta"], "--revoke needs a keyId"],
    [["publish", "ios", "--revoke="], "--revoke needs a keyId"],
    [["publish", "ios", "--revokes", "key"], "--revokes"],
    [["publish", "web"], "usage: akan-native update"],
    [["push"], "usage: akan-native update"],
  ])("refuses `update %p` before it reads or builds anything", async (argv, reason) => {
    await expect(update([...argv, "--app", join(root, "nowhere")])).rejects.toThrow(reason);
  });
});
