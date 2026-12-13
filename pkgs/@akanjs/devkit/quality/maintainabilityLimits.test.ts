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
});
