import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { TestFolders } from "akanjs/test/testFolders";
import { StaleModuleLists } from "./staleModuleLists";

const folders: ReturnType<typeof TestFolders.make>[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => folder.remove()));
});

const workspace = async (files: string[]) => {
  const folder = TestFolders.make("akan-stale-lists");
  folders.push(folder);
  for (const file of files) await Bun.write(path.join(folder.dir, file), "export default {};\n");
  return folder.dir;
};
const list = 'export * as invoice from "./invoice/invoice.constant";\n';

describe("StaleModuleLists", () => {
  test("names the sync of the scope whose list was left behind, and leaves any other error as it is", async () => {
    const root = await workspace(["apps/shop/akan.config.ts", "libs/billing/akan.config.ts"]);
    const file = path.join(root, "libs/billing/lib/cnst.ts");
    const message = `Cannot find module './invoice/invoice.constant' imported from ${file}`;
    expect(StaleModuleLists.explained(message, root)).toBe(message);

    await Bun.write(file, list);
    expect(StaleModuleLists.explained(message, root)).toBe(
      `${message}\nlibs/billing/lib/cnst.ts is generated and still names ./invoice/invoice.constant, which is gone: run \`akan sync billing\`.`,
    );
    expect(StaleModuleLists.explained("Unexpected }", root)).toBe("Unexpected }");
  });

  test("names the sync of an app for a library that is gone, whose own no command knows", async () => {
    const root = await workspace(["apps/shop/akan.config.ts", "apps/notes/readme.txt"]);
    await Bun.write(path.join(root, "libs/billing/lib/cnst.ts"), list);
    const message = 'Could not resolve: "./invoice/invoice.constant" (libs/billing/lib/cnst.ts:1:26)';
    const said = () => StaleModuleLists.explained(message, root).split("\n")[1];
    expect(said()).toBe("libs/billing is gone but for its generated files: run `akan sync shop`.");

    await Bun.write(path.join(root, "apps/cafe/akan.config.ts"), "export default {};\n");
    expect(said()).toEndWith("run `akan sync <app>`.");
  });
});
