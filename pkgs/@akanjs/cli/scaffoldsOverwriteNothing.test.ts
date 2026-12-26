import { afterEach, describe, expect, test } from "bun:test";
import path from "node:path";
import { CommandContainer } from "@akanjs/devkit/command";
import { createTempModule, tempRoots, writeJson, writeText } from "@akanjs/devkit/test/testHelpers";
import type { WorkflowApplyReport, WorkflowPlan, WorkflowPlanInputs } from "@akanjs/devkit/workflow";
import { ApplicationScript } from "./application/application.script";
import { LibraryScript } from "./library/library.script";
import { ModuleRunner } from "./module/module.runner";
import { ModuleScript } from "./module/module.script";
import { PackageScript } from "./package/package.script";
import { PageScript } from "./page/page.script";
import { ScalarScript } from "./scalar/scalar.script";
import { WorkflowRunner } from "./workflow/workflow.runner";

afterEach(() => CommandContainer.clear());
const track = tempRoots();

const mine = "// what a person wrote\n";
const myPage = 'import { page } from "akanjs/client";\n\nexport default page().render(() => "mine");\n';

const setup = async () => {
  const { root, workspace, app, module } = track(await createTempModule("task"));
  await writeJson(path.join(root, "tsconfig.json"), { compilerOptions: { paths: {} } });
  const treeOf = async () => {
    const files = await Array.fromAsync(new Bun.Glob("**").scan({ cwd: root, dot: true }));
    const kept = files.filter((file) => !file.startsWith(".akan")).sort();
    return Object.fromEntries(
      await Promise.all(
        kept.map(async (file) => [file, Bun.hash(await Bun.file(path.join(root, file)).bytes())] as const),
      ),
    );
  };
  return { root, workspace, app, module, treeOf };
};
type Setup = Awaited<ReturnType<typeof setup>>;

const scaffolds: [command: string, file: string, run: (temp: Setup) => Promise<unknown>][] = [
  [
    "create-module",
    "apps/demo/lib/task/Task.Util.tsx",
    ({ app }) => CommandContainer.get(ModuleScript).createModuleTemplate(app, "task"),
  ],
  [
    "create-module --page",
    "apps/demo/page/(demo)/(public)/memo/_index.tsx",
    ({ app }) => CommandContainer.get(ModuleScript).createModuleTemplate(app, "memo", { page: true }),
  ],
  [
    "create-service",
    "apps/demo/lib/_mail/mail.signal.ts",
    ({ app }) => CommandContainer.get(ModuleScript).createService(app, "mail"),
  ],
  [
    "create-service --endpoint false",
    "apps/demo/lib/_mail/mail.service.ts",
    ({ app }) => CommandContainer.get(ModuleScript).createService(app, "mail", { endpoint: false }),
  ],
  [
    "create-scalar",
    "apps/demo/lib/__scalar/money/money.constant.ts",
    ({ app }) => CommandContainer.get(ScalarScript).createScalar(app, "money"),
  ],
  ...(["view", "unit", "template"] as const).map((surface): (typeof scaffolds)[number] => [
    `create-${surface}`,
    `apps/demo/lib/task/Task.${surface[0]?.toUpperCase()}${surface.slice(1)}.tsx`,
    ({ module }) => CommandContainer.get(ModuleScript).createUi(module, surface),
  ]),
  [
    "create-crud-page",
    "apps/demo/page/(demo)/(public)/task/new/_index.tsx",
    ({ app, module }) =>
      CommandContainer.get(PageScript).createCrudPage(module, { app, basePath: null, single: false }),
  ],
  [
    "create-application",
    "apps/shop/env/env.server.local.ts",
    ({ workspace }) => CommandContainer.get(ApplicationScript).createApplication("shop", workspace),
  ],
  [
    "create-library",
    "libs/payment/env/env.server.testing.ts",
    ({ workspace }) => CommandContainer.get(LibraryScript).createLibrary("payment", workspace),
  ],
  [
    "create-package",
    "pkgs/tool/tsconfig.json",
    ({ workspace }) => CommandContainer.get(PackageScript).createPackage(workspace, "tool"),
  ],
];

describe("a scaffold", () => {
  for (const [command, file, run] of scaffolds)
    test(`${command} refuses where ${path.basename(file)} is already there, and writes nothing`, async () => {
      const temp = await setup();
      await writeText(path.join(temp.root, file), file.includes("/page/") ? myPage : mine);
      const before = await temp.treeOf();

      const refusal = await run(temp).then(
        () => null,
        (error: Error) => error.message,
      );

      expect(await temp.treeOf()).toEqual(before);
      expect(refusal).toContain("overwrites nothing");
      expect(refusal).toContain(path.basename(file).split(".")[0] === "env" ? "env/" : path.basename(file));
    });

  test("create-application says that git cannot bring the env files back", async () => {
    const { root, workspace } = await setup();
    await writeText(path.join(root, "apps/shop/env/env.server.local.ts"), mine);

    await expect(CommandContainer.get(ApplicationScript).createApplication("shop", workspace)).rejects.toThrow(
      "git ignores its env files",
    );
  });

  test("a folder that holds only the index a sync wrote is free", async () => {
    const { root, app } = await setup();
    await writeText(path.join(root, "apps/demo/lib/memo/index.ts"), "");
    await writeText(path.join(root, "apps/demo/lib/_mail/index.tsx"), "");
    const script = CommandContainer.get(ModuleScript);

    expect((await script.createModuleTemplate(app, "memo")).status).toBe("passed");
    expect((await script.createService(app, "mail")).status).toBe("passed");
  });
});

describe("a create workflow", () => {
  const flow = (temp: Setup, workflow: string, inputs: WorkflowPlanInputs) => {
    const { root, workspace } = temp;
    const runner = new WorkflowRunner();
    const planPath = path.join(root, `.akan/workflows/plans/${workflow}.json`);
    return {
      plan: async () =>
        JSON.parse(
          await runner.plan(workflow, { app: "demo", ...inputs }, { format: "json", workspace, out: planPath }),
        ) as WorkflowPlan,
      apply: async (dryRun = false) =>
        JSON.parse(
          await runner.apply(planPath, {
            format: "json",
            workspace,
            dryRun,
            operations: WorkflowRunner.operations(workspace),
          }),
        ) as WorkflowApplyReport,
    };
  };
  const refusal = (input: string, folder: string) =>
    expect.objectContaining({
      severity: "error",
      code: "workflow-scaffold-exists",
      input,
      message: expect.stringContaining(`${folder} already holds `),
    });

  test("says at plan time what is there, and predicts no change", async () => {
    const temp = await setup();
    await new ModuleRunner().createModuleTemplate(temp.module);
    await writeText(path.join(temp.root, "apps/demo/lib/__scalar/money/money.constant.ts"), mine);

    const module = await flow(temp, "create-module", { module: "task" }).plan();
    const scalar = await flow(temp, "create-scalar", { scalar: "money" }).plan();

    expect(module.diagnostics).toEqual([refusal("module", "apps/demo/lib/task")]);
    expect(scalar.diagnostics).toEqual([refusal("scalar", "apps/demo/lib/__scalar/money")]);
    expect([module.predictedChanges, scalar.predictedChanges]).toEqual([[], []]);
  });

  test("applied a second time, or on a plan from before the module was there, leaves the work done since", async () => {
    const temp = await setup();
    for (const [workflow, inputs, file] of [
      ["create-module", { module: "memo" }, "apps/demo/lib/memo/memo.service.ts"],
      ["create-scalar", { scalar: "money" }, "apps/demo/lib/__scalar/money/money.constant.ts"],
    ] as const) {
      const { plan, apply } = flow(temp, workflow, inputs);
      expect((await plan()).diagnostics).toEqual([]);
      expect((await apply()).status).toBe("passed");
      await writeText(path.join(temp.root, file), mine);
      const before = await temp.treeOf();

      for (const report of [await apply(), await apply(true)])
        expect(report).toMatchObject({
          status: "failed",
          changedFiles: [],
          diagnostics: [refusal(Object.keys(inputs)[0] ?? "", path.dirname(file))],
        });

      expect(await temp.treeOf()).toEqual(before);
    }
  });
});
