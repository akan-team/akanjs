import { expect, setDefaultTimeout, test } from "bun:test";
import path from "node:path";
import { makeCliTempWorkspace, tempRoots, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";

//? Each case boots the CLI from source in a fresh process.
setDefaultTimeout(60_000);

const track = tempRoots();

const uninstalled = async () => {
  const { root } = track(await makeCliTempWorkspace());
  await writeJson(path.join(root, "package.json"), { name: "repo", dependencies: { akanjs: "4.0.0" } });
  await writeJson(path.join(root, "tsconfig.json"), {});
  await writeJson(path.join(root, "apps/shop/tsconfig.json"), {});
  await writeJson(path.join(root, "apps/shop/package.json"), { name: "shop" });
  await writeText(path.join(root, "apps/shop/akan.config.ts"), "export default {};\n");
  return root;
};

const akan = async (cwd: string, args: string[]) => {
  const child = Bun.spawn([process.execPath, path.join(import.meta.dir, "index.ts"), ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, code] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  return { said: stdout + stderr, code };
};

test("a command that runs an app names the install a fresh clone lacks, and starts nothing", async () => {
  const root = await uninstalled();
  const [start, verify, help] = await Promise.all([
    akan(root, ["start", "shop"]),
    akan(root, ["verify", "shop"]),
    akan(root, ["start", "--help"]),
  ]);
  for (const [command, { said, code }] of Object.entries({ start, verify })) {
    expect(said).toContain(
      `akanjs is not installed in this workspace, and \`akan ${command}\` needs it: run \`bun install\``,
    );
    expect(code).toBe(2);
  }
  expect([help.said.includes("bun install"), help.code]).toEqual([false, 0]);
  expect(await Bun.file(path.join(root, "apps/shop/akan.app.json")).exists()).toBe(false);
});

test("a command that writes files goes on without the install", async () => {
  const root = await uninstalled();
  const { said, code } = await akan(root, ["sync", "shop"]);
  expect([said.includes("bun install"), code]).toEqual([false, 0]);
  expect(await Bun.file(path.join(root, "apps/shop/akan.app.json")).exists()).toBe(true);
});
