import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { UnlistedModules } from "./unlistedModules";

describe("UnlistedModules", () => {
  let root: string;
  const file = (relative: string) => path.join(root, relative);
  const write = async (relative: string, source = "export {};\n") => await Bun.write(file(relative), source);
  const lines: string[] = [];
  let told = Promise.withResolvers<void>();
  const next = async () => {
    await told.promise;
    told = Promise.withResolvers<void>();
    return lines.splice(0);
  };

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "akan-unlisted-modules-"));
    await write("apps/shop/lib/cnst.ts", 'import * as noteCnst from "./note/note.constant";\n');
    await write("apps/shop/lib/srv.ts", 'import { PingService } from "./_ping/ping.service";\n');
    for (const list of ["db", "dict", "sig", "st"]) await write(`apps/shop/lib/${list}.ts`);
    for (const relative of ["note/note.constant", "_ping/ping.service", "__client/note.signal", "note/other.store"])
      await write(`apps/shop/lib/${relative}.ts`);
    await write("apps/fresh/lib/note/note.constant.ts");
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("names the sync for a module its app's lists do not name, once, and again after it was listed", async () => {
    const modules = new UnlistedModules({
      workspaceRoot: root,
      settleMs: 0,
      logger: {
        warn: (line: string) => {
          lines.push(line);
          told.resolve();
        },
      },
    });
    const listed = ["note/note.constant", "_ping/ping.service", "__client/note.signal", "note/other.store"].map(
      (relative) => file(`apps/shop/lib/${relative}.ts`),
    );
    const arrived = ["tome/tome.constant", "tome/tome.signal", "__scalar/size/size.dictionary"].map((relative) =>
      file(`apps/shop/lib/${relative}.ts`),
    );
    for (const target of arrived) await Bun.write(target, "export {};\n");
    const unsynced = file("apps/fresh/lib/note/note.constant.ts");
    modules.note([...listed, ...arrived, unsynced, file("apps/shop/lib/gone/gone.constant.ts")]);
    expect(await next()).toEqual([
      "apps/shop/lib/__scalar/size/size.dictionary.ts and 2 more are in no generated list of apps/shop/lib, so the app runs without them: run `akan sync shop`.",
    ]);

    await write("apps/shop/lib/note/note.store.ts");
    modules.note([...arrived, file("apps/shop/lib/note/note.store.ts")]);
    expect(await next()).toEqual([
      "apps/shop/lib/note/note.store.ts is in no generated list of apps/shop/lib, so the app runs without it: run `akan sync shop`.",
    ]);
  });
});
