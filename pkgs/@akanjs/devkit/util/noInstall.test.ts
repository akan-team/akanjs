import { afterEach, expect, test } from "bun:test";
import path from "node:path";
import { tempDirs, writeText } from "../test/testHelpers";
import { ServerEnvProfile } from "../transforms/serverEnvProfile";
import { SignalDescriptors } from "../transforms/signalDescriptors";
import { DictionaryTexts } from "../workspace/dictionaryTexts";

const tempRoot = tempDirs("akan-no-install-");
const registries: Bun.Server<undefined>[] = [];
afterEach(async () => {
  for (const registry of registries.splice(0)) await registry.stop(true);
});

/** A workspace nothing is installed in, whose registry notes who asks and has nothing to give. */
const uninstalledRoot = async () => {
  const asked: string[] = [];
  const registry = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: ({ url }) => {
      asked.push(new URL(url).pathname);
      return new Response("nothing here", { status: 404 });
    },
  });
  registries.push(registry);
  const root = await tempRoot();
  await writeText(path.join(root, "package.json"), '{ "name": "repo", "version": "1.0.0" }\n');
  await writeText(path.join(root, "bunfig.toml"), `[install]\nregistry = "${registry.url.href}"\n`);
  const write = async (file: string, content: string) => {
    await writeText(path.join(root, file), content);
    return path.join(root, file);
  };
  return { root, asked, write };
};

test("the texts of a workspace nothing is installed in are left unread, and no package is fetched for them", async () => {
  const { root, asked, write } = await uninstalledRoot();
  await write(
    "libs/shop/lib/dict.ts",
    'import { base } from "absent-dictionary";\nexport const dictionary = { base };\n',
  );
  await expect(DictionaryTexts.read(path.join(root, "libs/shop"), root)).rejects.toThrow("absent-dictionary");
  expect(asked).toEqual([]);
});

test("so are its signals", async () => {
  const { root, asked, write } = await uninstalledRoot();
  await write("libs/shop/lib/sig.ts", 'export { fetch, getSerializedSignalOf } from "absent-signal";\n');
  const call = `${SignalDescriptors.pieceMacroImport}\nexport const held = getSerializedSignalOf("task");\n`;
  const piece = await write("libs/shop/lib/__client/task.fetch.ts", call);
  const unread: string[] = [];
  const descriptors = new SignalDescriptors(root, ["libs/shop"], { onUnread: (reason) => unread.push(reason) });
  expect(await descriptors.inline(call, piece)).toBeNull();
  expect(unread.join()).toContain("absent-signal");
  expect(asked).toEqual([]);
});

test("so are its server's settings", async () => {
  const { root, asked, write } = await uninstalledRoot();
  const file = await write("apps/shop/env/env.server.ts", 'export { env } from "absent-settings";\n');
  await expect(ServerEnvProfile.evaluate(file, root)).rejects.toThrow();
  expect(asked).toEqual([]);
});
