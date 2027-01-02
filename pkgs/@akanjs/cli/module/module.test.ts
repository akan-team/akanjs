import { afterEach, describe, expect, test } from "bun:test";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { CommandContainer } from "@akanjs/devkit/command";
import { LibExecutor, ModuleExecutor, WorkspaceExecutor } from "@akanjs/devkit/executors";
import {
  createCallRecorder,
  createTempApp,
  createTempLib,
  createTempModule,
  tempRoots,
  writeTempLib,
  writeText,
} from "@akanjs/devkit/test/testHelpers";
import { renderPrimitiveReport } from "@akanjs/devkit/workflow";
import { LibraryRunner } from "../library/library.runner";
import { ScalarRunner } from "../scalar/scalar.runner";
import { ScalarScript } from "../scalar/scalar.script";
import { ModuleRunner } from "./module.runner";
import { ModuleScript } from "./module.script";

afterEach(() => CommandContainer.clear());
const track = tempRoots();

describe("ModuleRunner", () => {
  test("creates full module template files in the target module directory", async () => {
    const { module } = track(await createTempModule("post"));
    const runner = new ModuleRunner();

    const files = await runner.createModuleTemplate(module);

    expect(files.abstract.filename).toBe("post.abstract.md");
    expect(files.abstract.content).toContain("# post Abstract");
    expect(files.abstract.content).toContain("Post represents post records managed by the app.");
    expect(files.abstract.content).toContain("## Rules");
    expect(files.abstract.content).not.toContain("## Purpose");
    expect(files.abstract.content).toContain("nobody creates, updates or removes one until the slice names a guard");
    expect(files.signal.content).toContain("root: None, get: Public, cru: None");
    expect(files.signal.content).toContain("init({ guards: [Public] })");
    expect(files.signal.content).not.toContain("@libs/shared/srvkit");
    expect(files.constant.filename).toBe("post.constant.ts");
    expect(files.constant.content).not.toContain("field: field(String).optional()");
    expect(files.dictionary.filename).toBe("post.dictionary.ts");
    expect(files.dictionary.content).not.toContain('field: t(["Field", "필드"])');
    expect(files.dictionary.content).toContain('t(["Post", "Post"]).desc(["Enter post.", "Post 값을 입력합니다."])');
    expect(files.dictionary.content).not.toContain("Post description");
    expect(files.dictionary.content).toContain('      .desc(["Every post", "모든 Post"])');
    expect(files.service.content).toContain("serve");
    expect(files.signal.content).toContain("signal");
    expect(files.unit.filename).toBe("Post.Unit.tsx");
    expect(files.view.filename).toBe("Post.View.tsx");
    expect(files.template.filename).toBe("Post.Template.tsx");
    expect(await Bun.file(`${module.cwdPath}/post.constant.ts`).exists()).toBe(true);
    expect(await Bun.file(`${module.cwdPath}/post.abstract.md`).exists()).toBe(true);
    expect(await Bun.file(`${module.cwdPath}/Post.View.tsx`).exists()).toBe(true);
    expect(await Bun.file(`${module.cwdPath}/Post.Util.tsx`).text()).toContain(
      '<Model.Remove className="flex items-center gap-1" modelId={postId} slice={fetch.slice.post}>',
    );
  });

  test("guards the scaffolded slice with libs/shared's Admin when the system mounts it", async () => {
    const { app, module } = track(await createTempModule("post"));
    await app.writeFile("lib/srv.ts", 'export * as shared from "@libs/shared/lib/srv";\n');

    const files = await new ModuleRunner().createModuleTemplate(module);

    expect(files.signal.content).toContain('import { Admin } from "@libs/shared/srvkit";');
    expect(files.signal.content).toContain("root: Admin, get: Public, cru: Admin");
    expect(files.signal.content).not.toContain("None");
    expect(files.abstract.content).toContain("only an admin creates, updates or removes one");
  });

  test("creates service module template files without database files", async () => {
    const { app } = track(await createTempModule("unused"));
    const service = ModuleExecutor.from(app, "_localBuild");
    const runner = new ModuleRunner();

    const files = await runner.createService(service);

    expect(files.abstract.filename).toBe("localBuild.abstract.md");
    expect(files.abstract.content).toStartWith("# localBuild Service Abstract\n");
    expect(files.abstract.content).toContain("## Rules");
    expect(files.abstract.content).not.toContain("## Agent Notes");
    expect(files.service.filename).toBe("localBuild.service.ts");
    expect(files.service.content).toContain('serve("localBuild" as const');
    expect(files.signal?.content).toContain("LocalBuildEndpoint");
    expect(files.store?.content).toContain('store("localBuild" as const');
    expect(files.dictionary?.content).toContain('serviceDictionary(["en", "ko"])');
    expect(files.dictionary?.content).not.toContain("modelDictionary");
    expect(await Bun.file(`${app.cwdPath}/lib/_localBuild/localBuild.service.ts`).exists()).toBe(true);
    expect(await Bun.file(`${app.cwdPath}/lib/_localBuild/localBuild.abstract.md`).exists()).toBe(true);
    expect(await Bun.file(`${app.cwdPath}/lib/_localBuild/localBuild.signal.ts`).exists()).toBe(true);
    expect(await Bun.file(`${app.cwdPath}/lib/_localBuild/localBuild.store.ts`).exists()).toBe(true);
    expect(await Bun.file(`${app.cwdPath}/lib/_localBuild/localBuild.dictionary.ts`).exists()).toBe(true);
    expect(await Bun.file(`${app.cwdPath}/lib/_localBuild/localBuild.constant.ts`).exists()).toBe(false);
  });

  test("writes only the service and its abstract for a service with no endpoint, and the barrels skip the rest", async () => {
    const { app } = track(await createTempModule("unused"));
    const service = ModuleExecutor.from(app, "_localBuild");

    const files = await new ModuleRunner().createService(service, { endpoint: false });

    expect(Object.keys(files).sort()).toEqual(["abstract", "service"]);
    expect(files.abstract.content).not.toContain("signal");
    expect((await readdir(`${app.cwdPath}/lib/_localBuild`)).sort()).toEqual([
      "localBuild.abstract.md",
      "localBuild.service.ts",
    ]);

    await app.scan();
    expect(await app.readFile("lib/sig.ts")).toContain("class LocalBuildEndpoint extends endpoint(srv.localBuild");
    expect(await app.readFile("lib/sig.ts")).not.toContain("localBuild.signal");
    expect(await app.readFile("lib/dict.ts")).not.toContain("localBuild");
    expect(await app.readFile("lib/st.ts")).not.toContain("localBuild");
    expect(await app.readFile("lib/srv.ts")).toContain("ServiceModel.from(LocalBuildService)");
  }, 240_000);

  test("writes the dictionary of a new module, service or scalar in the app's languages", async () => {
    const { root, app, module } = track(await createTempModule("memo"));
    const i18n = { defaultLocale: "ja", locales: ["ja", "ko"] };
    await writeText(path.join(root, "apps/demo/akan.config.ts"), `export default ${JSON.stringify({ i18n })};\n`);
    const runner = new ModuleRunner();

    const { dictionary } = await runner.createModuleTemplate(module);
    const service = await runner.createService(ModuleExecutor.from(app, "_mail"));
    const scalar = await new ScalarRunner().applyScalarTemplate(app, "geoPoint");

    expect(dictionary.content).toContain('modelDictionary(["ja", "ko"])');
    expect(dictionary.content).toContain('name: t(["Name", "이름"]).desc(["Name", "이름"]),');
    expect(service.dictionary?.content).toContain('serviceDictionary(["ja", "ko"])');
    expect(scalar.dictionary.content).toContain('scalarDictionary(["ja", "ko"])');
  });

  test("a library's new module takes the languages of the library's own dictionary", async () => {
    const { root, lib } = track(await createTempLib("payment"));
    await new LibraryRunner().createLibrary("payment", lib.workspace);
    const own = path.join(root, "libs/payment/lib/_payment/payment.dictionary.ts");
    await writeText(own, (await Bun.file(own).text()).replace('["en", "ko"]', '["en"]'));

    const { dictionary } = await new ModuleRunner().createModuleTemplate(ModuleExecutor.from(lib, "invoice"));

    expect(dictionary.content).toContain('modelDictionary(["en"])');
    expect(dictionary.content).toContain('name: t(["Name"]).desc(["Name"]),');
  });

  test("creates individual component templates through the parent system", async () => {
    const { module } = track(await createTempModule("comment"));
    const runner = new ModuleRunner();

    const { component } = await runner.createComponentTemplate(module, "view");

    expect(component.filename).toBe("Comment.View.tsx");
    expect(component.content).toContain("export const General");
    expect(await Bun.file(`${module.sys.cwdPath}/lib/comment/Comment.View.tsx`).exists()).toBe(true);
  });
});

describe("ModuleScript", () => {
  const fakeSys = (recorder: ReturnType<typeof createCallRecorder>) => ({
    type: "app",
    name: "demo",
    cwdPath: "/nowhere/apps/demo",
    workspace: { getLibs: async () => [] },
    exists: async () => false,
    scan: async ({ write = true }: { write?: boolean } = {}) => {
      if (write) recorder.record("scan");
      return { getLibInfos: () => new Map() };
    },
  });

  test("creates module template, optionally creates crud page, and scans system", async () => {
    const script = CommandContainer.get(ModuleScript);
    const recorder = createCallRecorder();
    const sys = fakeSys(recorder);
    script.moduleRunner.createModuleTemplate = async (module) => {
      recorder.record("createModuleTemplate", module.name);
      return {
        signal: { filename: "post.signal.ts", content: "{ guards: { root: Admin, get: Admin, cru: Admin } }" },
      } as never;
    };
    script.pageScript.assertNoCrudPage = async (module) => recorder.record("assertNoCrudPage", module.name);
    script.pageScript.createCrudPage = async (module, options) =>
      recorder.record("createCrudPage", module.name, options);

    const report = await script.createModuleTemplate(sys as never, "post", { page: true });

    expect(recorder.names()).toEqual(["assertNoCrudPage", "createModuleTemplate", "createCrudPage", "scan"]);
    expect(recorder.calls[2]?.args[1]).toMatchObject({ basePath: null, single: false });
    expect(report).toMatchObject({
      schemaVersion: 1,
      command: "create-module",
      status: "passed",
      validationCommands: [{ command: "akan verify demo" }],
    });
    expect(report.notes).toBeUndefined();
  });

  test("ends with the guards that let anybody read the new module", async () => {
    const { app } = track(await createTempApp("demo"));
    const note = "Anybody can read memo until its guards change: `get` and `inPublic` in lib/memo/memo.signal.ts.";
    const report = await CommandContainer.get(ModuleScript).createModuleTemplate(app, "memo");
    expect(report).toMatchObject({ status: "passed", diagnostics: [], notes: [note] });
    expect(renderPrimitiveReport(report).trimEnd().split("\n").at(-1)).toBe(note);
    const service = await CommandContainer.get(ModuleScript).createService(app, "mail");
    expect(service.notes).toBeUndefined();
  });

  test("creates service module and scans system", async () => {
    const script = CommandContainer.get(ModuleScript);
    const recorder = createCallRecorder();
    const sys = fakeSys(recorder);
    script.moduleRunner.createService = async (module, options) => {
      recorder.record("createService", module.name, options);
      return {} as never;
    };

    const report = await script.createService(sys as never, "localBuild", { endpoint: false });

    expect(recorder.names()).toEqual(["createService", "scan"]);
    expect(recorder.calls[0]?.args).toEqual(["_localBuild", { endpoint: false }]);
    expect(report.command).toBe("create-service");
    expect(report.generatedFiles.map((file) => file.action)).toContain("sync");
  });

  test("refuses a module or service name that is not one plain path segment before writing", async () => {
    const script = CommandContainer.get(ModuleScript);
    const recorder = createCallRecorder();
    const sys = fakeSys(recorder);
    script.moduleRunner.createModuleTemplate = async (module) => {
      recorder.record("createModuleTemplate", module.name);
      return {} as never;
    };
    script.moduleRunner.createService = async (module) => {
      recorder.record("createService", module.name);
      return {} as never;
    };

    for (const name of ["..", "../x", "a/b", "/tmp/x", ""]) {
      await expect(script.createModuleTemplate(sys as never, name)).rejects.toThrow(
        `${JSON.stringify(name)} is no module name: it becomes part of file, class and variable names`,
      );
      await expect(script.createService(sys as never, name)).rejects.toThrow(
        `${JSON.stringify(name)} is no service name`,
      );
    }

    expect(recorder.names()).toEqual([]);
  });

  test("refuses a name that is no camelCase identifier or is taken, and writes nothing", async () => {
    const { root, app } = track(await createTempApp("demo"));
    const script = CommandContainer.get(ModuleScript);
    await script.createModuleTemplate(app, "memo");
    await script.createService(app, "mail");
    const filesOf = async () => (await Array.fromAsync(new Bun.Glob("**").scan({ cwd: root, dot: true }))).sort();
    const before = await filesOf();

    for (const [name, reason] of [
      ["user-profile", "Use userProfile"],
      ["user_profile", "Use userProfile"],
      ["class", "reserved word"],
      ["base", "the generated files already use"],
    ] as const) {
      await expect(script.createModuleTemplate(app, name)).rejects.toThrow(reason);
      await expect(script.createService(app, name)).rejects.toThrow(reason);
    }

    await expect(script.createModuleTemplate(app, "mail")).rejects.toThrow("is the name of apps/demo/lib/_mail");
    await expect(script.createService(app, "memo")).rejects.toThrow("is the name of apps/demo/lib/memo");
    await expect(script.createModuleTemplate(app, "meMo")).rejects.toThrow("is the name of apps/demo/lib/memo");

    expect(await filesOf()).toEqual(before);
  });
});

describe("ModuleScript beside a library", () => {
  const constant = (name: string, folder = name) => ({ [`lib/${folder}/${name}.constant.ts`]: "export {};\n" });
  const signal = (model: string, guards: string) =>
    `import { Staff } from "../../srvkit";\nimport { Public, slice } from "akanjs/signal";\n\nexport class ${model}Slice extends slice(srv.x, { guards: ${guards} }, () => ({})) {}\n`;

  const marketplace = async (uses = 'export * from "@libs/market";\n') => {
    const { root, app } = track(await createTempApp("demo"));
    await writeText(path.join(root, "apps/demo/common/uses.ts"), uses);
    await writeTempLib(root, "market", {
      ...constant("seller"),
      "lib/seller/seller.signal.ts": signal("Seller", "{ root: Staff, get: Public, cru: Staff }"),
      ...constant("pushLog"),
      ...constant("address", "__scalar/address"),
      "lib/_mail/mail.service.ts": "export {};\n",
    });
    const filesOf = async () =>
      (await Array.fromAsync(new Bun.Glob("**").scan({ cwd: path.join(root, "apps/demo"), dot: true }))).sort();
    return { root, app, filesOf, script: CommandContainer.get(ModuleScript) };
  };

  test("extends the library's model of that name, with its guards and without the files it does not need", async () => {
    const { app, script } = await marketplace();

    const { status, changedFiles, notes } = await script.createModuleTemplate(app, "seller");

    const written = [
      "abstract.md",
      ..."constant dictionary document service signal store".split(" ").map((r) => `${r}.ts`),
    ];
    expect((await readdir(`${app.cwdPath}/lib/seller`)).sort()).toEqual(written.map((file) => `seller.${file}`));
    expect([status, changedFiles.map(({ path }) => path).sort()]).toEqual([
      "passed",
      written.map((file) => `apps/demo/lib/seller/seller.${file}`),
    ]);
    expect(notes?.[0]).toStartWith("seller extends the model of libs/market: ");
    const source = await app.readFile("lib/seller/seller.signal.ts");
    expect(source).toContain('import { Staff } from "@libs/market/srvkit";');
    expect(source).toContain("      root: Staff,\n      get: Public,\n      cru: Staff,\n");
    expect(await app.readFile("lib/seller/seller.constant.ts")).toContain(
      "export class SellerInput extends via((field) => ({}), ...seller.inputs) {}",
    );
    expect(await app.readFile("lib/__lib/lib.constant.ts")).toContain("inputs: [market.SellerInput] as const");
    expect(await app.readFile("lib/seller/seller.abstract.md")).toContain(
      "Extends the seller of `libs/market/lib/seller`",
    );
  });

  test("says so where the library's guards cannot be copied, and leaves every one closed", async () => {
    const { root, app, script } = await marketplace();
    await writeText(path.join(root, "libs/market/lib/seller/seller.signal.ts"), signal("Seller", "ownGuards"));

    const { notes } = await script.createModuleTemplate(app, "seller");

    expect(notes?.[1]).toBe(
      "The guards of libs/market could not be copied, so nothing reads or writes seller until lib/seller/seller.signal.ts names some.",
    );
    expect(await app.readFile("lib/seller/seller.signal.ts")).toContain(
      "      root: None,\n      get: None,\n      cru: None,\n",
    );
  });

  test("a library that uses another one extends its models the same way", async () => {
    const { root, script } = await marketplace();
    await writeTempLib(root, "outlet", { "common/uses.ts": 'export * from "@libs/market";\n' });
    const outlet = LibExecutor.from(WorkspaceExecutor.fromRoot({ workspaceRoot: root, repoName: "repo" }), "outlet");

    await script.createModuleTemplate(outlet, "seller", { page: true });

    expect(await outlet.readFile("lib/seller/seller.service.ts")).toContain("...seller.services");
    expect(await outlet.readFile("lib/seller/seller.abstract.md")).toContain("with what libs/outlet adds to it");
  });

  test("writes a module of the app's own beside a library it uses nothing of, and says which one holds the name", async () => {
    const { app, script } = await marketplace("export {};\n");

    const { notes } = await script.createModuleTemplate(app, "seller");

    expect(await app.readFile("lib/seller/seller.constant.ts")).toContain("name: field(String)");
    expect(notes?.at(-1)).toBe(
      "libs/market has a model seller too, but demo uses nothing of that library, so this one stands alone. To extend the library's instead, import from @libs/market first, then scaffold it again.",
    );
  });

  test("refuses what would take the place of something of the library, names the way, and writes nothing", async () => {
    const { app, script, filesOf } = await marketplace();
    await app.scan();
    const before = await filesOf();
    const scalars = CommandContainer.get(ScalarScript);

    for (const [run, message] of [
      [
        () => script.createModuleTemplate(app, "pushlog"),
        '"pushlog" is the name of libs/market/lib/pushLog, in other letters. Use pushLog to extend it, or choose another name',
      ],
      [
        () => script.createModuleTemplate(app, "mail"),
        '"mail" is the name of libs/market/lib/_mail. Use it as srv.market.MailService, or choose another name',
      ],
      [
        () => script.createService(app, "mail"),
        '"mail" is no service name: "mail" is the name of libs/market/lib/_mail. Use it as srv.market.MailService',
      ],
      [
        () => script.createService(app, "seller"),
        '"seller" is the name of libs/market/lib/seller. Extend that model with create-module seller, or choose another name',
      ],
      [
        () => scalars.createScalar(app, "address"),
        '"address" is the name of libs/market/lib/__scalar/address. Use it as cnst.market.Address, or choose another name',
      ],
      [
        () => script.createModuleTemplate(app, "seller", { page: true }),
        "a module that extends the one of libs/market starts without them. Leave --page out.",
      ],
    ] as const)
      await expect(run()).rejects.toThrow(message);

    expect(await filesOf()).toEqual(before);
  });
});
