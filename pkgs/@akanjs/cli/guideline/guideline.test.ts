import { afterEach, describe, expect, mock, test } from "bun:test";
import path from "node:path";
import { CommandContainer } from "@akanjs/devkit/commandDecorators";
import { Prompter } from "@akanjs/devkit/guideline/prompter";

afterEach(() => {
  CommandContainer.clear();
  mock.restore();
});

describe("GuidelineScript", () => {
  test("lists and loads bundled guideline instructions", async () => {
    const guidelines = await Prompter.listGuidelines();
    const framework = await Prompter.getInstruction("framework");

    expect(guidelines).toContain("framework");
    expect(framework).toContain("Akan.js Framework Guide");
  });

  test("the guideline docs page lists exactly the guidelines the CLI ships", async () => {
    const page = path.resolve(import.meta.dir, "../../../../apps/akan/page/(docs)/references/cli/guideline.tsx");
    const source = await Bun.file(page).text();
    const rows = source.slice(source.indexOf("const workspaceRows = ["), source.indexOf("return (\n      <Scroll>"));
    const documented = [...rows.matchAll(/^\s+name: "(\w+)",$/gm)].map(([, name]) => name);
    expect(documented.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))).toEqual(await Prompter.listGuidelines());
  });

  test("no guideline ships the author checklist", async () => {
    for (const name of await Prompter.listGuidelines())
      expect([name, await Prompter.getInstruction(name)]).not.toEqual([
        name,
        expect.stringContaining("The output contract tells the model which file paths to return."),
      ]);
  });
});
