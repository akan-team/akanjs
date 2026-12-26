import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { createTempApp, TestFolders, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import { VerifyDrivers } from "./verifyDrivers";
import { VerifyReport } from "./verifyReport";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => TestFolders.remove(root)));
});

const accepted = { bullmq: "^5.81.5", ioredis: "^5.11.1 || ^6.2.0", postgres: "^3.4.9" };

const appWith = async (mode: string, declared: Record<string, string>, installed: Record<string, string>) => {
  const { root, app } = await createTempApp();
  roots.push(root);
  await writeText(
    path.join(app.cwdPath, "akan.config.ts"),
    `export default { database: { modes: [${JSON.stringify(mode)}] } };\n`,
  );
  await writeJson(path.join(root, "package.json"), { name: "repo", version: "1.0.0", dependencies: declared });
  const manifests = Object.entries({ ...installed, akanjs: "4.0.3" });
  for (const [name, version] of manifests)
    await writeJson(path.join(root, "node_modules", name, "package.json"), {
      name,
      version,
      ...(name === "akanjs" ? { peerDependencies: accepted } : {}),
    });
  return app;
};

const newest = { bullmq: "^6.9.2", ioredis: "^6.2.0", postgres: "^4.4.0" };
const versions = { bullmq: "6.9.2", ioredis: "6.2.0", postgres: "4.4.0" };

describe("VerifyDrivers", () => {
  test("names each driver of the app's modes that is of a newer major, with the command that takes the right one", async () => {
    const found = await VerifyDrivers.found([await appWith("cluster", newest, versions)]);
    const report = VerifyReport.text({ ok: true, targets: ["demo"], ms: 0, steps: [], diagnostics: found });

    expect(found.map(({ severity, fix }) => [severity, fix])).toEqual([
      ["warning", "bun add bullmq@^5.81.5"],
      ["warning", "bun add postgres@^3.4.9"],
    ]);
    expect(report).toContain(
      "package.json warning akan.database.driver bullmq 6.9.2 is of a newer major than Akan.js works with, and a declared database mode uses it fix: bun add bullmq@^5.81.5",
    );
  });

  test("reads the declared range of a driver that is not installed yet", async () => {
    const [found] = await VerifyDrivers.found([await appWith("multiple", newest, {})]);
    expect(found?.message).toStartWith("bullmq ^6.9.2 is of a newer major");
  });

  test("says nothing of what no declared mode imports, what the workspace does not declare, and a major that works", async () => {
    expect(await VerifyDrivers.found([await appWith("single", newest, versions)])).toEqual([]);
    expect(await VerifyDrivers.found([await appWith("multiple", {}, versions)])).toEqual([]);
    const { bullmq, ioredis } = accepted;
    const working = { bullmq, ioredis, postgres: newest.postgres };
    expect(await VerifyDrivers.found([await appWith("multiple", working, { bullmq: "5.90.0" })])).toEqual([]);
    expect(await VerifyDrivers.found([])).toEqual([]);
  });
});
