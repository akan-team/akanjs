import { describe, expect, test } from "bun:test";
import path from "node:path";
import type { App } from "../command";
import { tempDirs, writeText } from "../test/testHelpers";
import { StorePrivacy } from "./storePrivacy";

const makeTempRoot = tempDirs("akan-store-privacy-");
const option = (calls: string) =>
  `import { AkanOption } from "akanjs/server";\n\nexport const option = new AkanOption()${calls};\n`;

const noteOf = async (files: { app?: string; shared?: string }, platform: "ios" | "android" = "ios") => {
  const root = await makeTempRoot();
  const app = {
    name: "shop",
    cwdPath: path.join(root, "apps/shop"),
    workspace: { workspaceRoot: root },
    getScanInfo: () => ({ getLibs: () => ["shared"] }),
  } as unknown as App;
  if (files.app !== undefined) await writeText(path.join(app.cwdPath, "lib/option.ts"), files.app);
  if (files.shared !== undefined) await writeText(path.join(root, "libs/shared/lib/option.ts"), files.shared);
  return await StorePrivacy.note(app, platform);
};

describe("StorePrivacy.note", () => {
  test("an app that takes client reports is told of the store's own name for its crashes", async () => {
    const app = option("\n  .setClientReport({ sampleRate: 0.25 })");
    expect(await noteOf({ app })).toContain("Crash Data");
    expect(await noteOf({ app }, "android")).toContain("Crash logs");
    expect(await noteOf({ shared: option(".setClientReport()") })).toContain("setClientReport");
  });

  test("an app that takes none is told nothing", async () => {
    expect(await noteOf({})).toBeNull();
    expect(await noteOf({ app: option("") })).toBeNull();
    expect(await noteOf({ app: option("\n  // .setClientReport()\n  .setErrorReporter(null)") })).toBeNull();
    expect(await noteOf({ app: option(".setClientReport(false)") })).toBeNull();
  });

  test("the app's own setting stands over a library's, as in the server", async () => {
    const on = option(".setClientReport(true)");
    const off = option(".setClientReport(false)");
    expect(await noteOf({ shared: on, app: off })).toBeNull();
    expect(await noteOf({ shared: off, app: on })).toContain("setClientReport");
  });
});
