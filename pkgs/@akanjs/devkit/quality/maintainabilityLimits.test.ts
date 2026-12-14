import { describe, expect, test } from "bun:test";
import path from "node:path";
import { MaintainabilityLimits } from "./maintainabilityLimits";

const repoRoot = path.resolve(import.meta.dir, "../../../..");
const textOf = async (relativePath: string) =>
  (await Bun.file(path.join(repoRoot, relativePath)).text()).replace(/\s+/g, " ");

const limits = MaintainabilityLimits;
const clientKinds = [".Zone.tsx", ".Util.tsx", ".Template.tsx", ".Unit.tsx", ".View.tsx", ".store.ts"] as const;

describe("MaintainabilityLimits in the written rules", () => {
  test("the gates rule gives each limit as the gate holds it", async () => {
    const gates = await textOf("pkgs/@akanjs/devkit/guidelines/conventions/rules/gates.md");
    const clientMax = limits.fileMaxLines[".Zone.tsx"];
    for (const kind of clientKinds) expect(limits.fileMaxLines[kind]).toBe(clientMax);
    expect(Object.values(limits.folderMaxLines)).toEqual([clientMax, clientMax]);
    expect(limits.fileMaxLines[".document.ts"]).toBe(limits.fileMaxLines[".service.ts"]);

    for (const phrase of [
      `a \`ui/\` / \`webkit/\` file over ${clientMax} lines`,
      `a service or document over ${limits.fileMaxLines[".service.ts"]}`,
      `an abstract over ${limits.fileMaxLines[".abstract.md"]}`,
      `a component or hook over ${limits.componentMaxLines}`,
      `reaching \`st\` more than ${limits.componentMaxStoreAccesses} times`,
      `a file over ${limits.packageFileMaxLines} lines`,
      `a function over ${limits.functionMaxLines} (\`akan.size.function\`)`,
      `a class over ${limits.classMaxMembers} members (\`akan.size.class\`)`,
    ])
      expect(gates).toContain(phrase);
  });

  test("the repository guide gives the package budget as the gate holds it", async () => {
    expect(await textOf("AGENTS.md")).toContain(
      `a file ≤ ${limits.packageFileMaxLines} lines, a function ≤ ${limits.functionMaxLines} (\`akan.size.function\`), a class ≤ ${limits.classMaxMembers} members`,
    );
  });

  test("the repository guide names each facet the bare-error rule holds", async () => {
    const roots = limits.bareErrorRoots.get("akanjs") ?? [];
    expect(roots).toEqual([
      "server/",
      "service/",
      "signal/",
      "constant/",
      "document/",
      "fetch/",
      "store/",
      "common/",
      "base/",
      "client/",
      "ui/",
      "webkit/",
    ]);
    expect(await textOf("AGENTS.md")).toContain(
      `In \`pkgs/akanjs\`, ${roots
        .map((root) => `\`${root}\``)
        .join(", ")
        .replace(/, ([^,]*)$/, " and $1")} fail with an \`AkanError\` subclass`,
    );
  });

  test("a file holds bare errors only under an akanjs request-path facet", () => {
    expect(limits.holdsBareErrors("akanjs", "constant/purify.ts")).toBe(true);
    expect(limits.holdsBareErrors("akanjs", "document/queryEvaluator.ts")).toBe(true);
    expect(limits.holdsBareErrors("akanjs", "fetch/client/httpClient.ts")).toBe(true);
    expect(limits.holdsBareErrors("akanjs", "store/baseSt.ts")).toBe(true);
    expect(limits.holdsBareErrors("akanjs", "common/version.ts")).toBe(true);
    expect(limits.holdsBareErrors("akanjs", "base/base.ts")).toBe(true);
    expect(limits.holdsBareErrors("akanjs", "base/akanError.ts")).toBe(false);
    expect(limits.holdsBareErrors("akanjs", "client/router.ts")).toBe(true);
    expect(limits.holdsBareErrors("akanjs", "ui/Signal/Arg.tsx")).toBe(true);
    expect(limits.holdsBareErrors("akanjs", "webkit/bootCsr.tsx")).toBe(true);
    expect(limits.holdsBareErrors("akanjs", "test/testServer.ts")).toBe(false);
    expect(limits.holdsBareErrors("other", "constant/purify.ts")).toBe(false);
  });
});
