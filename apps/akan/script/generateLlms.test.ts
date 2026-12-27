import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

describe("the docs as text", () => {
  let root = "";
  const read = async (file: string) => await Bun.file(path.join(root, file)).text();
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "akan-llms-"));
    const written = Bun.spawn(["bun", path.join(import.meta.dir, "generateLlms.ts"), root], { stdout: "ignore" });
    expect(await written.exited).toBe(0);
  }, 60_000);
  afterAll(async () => await rm(root, { recursive: true, force: true }));

  test("an option is refused, not taken for the folder to write to", async () => {
    const script = path.join(import.meta.dir, "generateLlms.ts");
    for (const args of [["--check"], ["-h"], [path.join(root, "again"), "--check"]]) {
      const run = Bun.spawn(["bun", script, ...args], { cwd: root, stdout: "ignore", stderr: "pipe" });
      expect(await new Response(run.stderr).text()).toContain("takes no option");
      expect(await run.exited).toBe(1);
    }
    for (const folder of ["--check", "-h", "again"]) expect(existsSync(path.join(root, folder))).toBe(false);
  }, 60_000);

  test("the index names every page, so a task has a way to its own", async () => {
    const index = await read("llms.txt");
    for (const file of new Bun.Glob("llms/pages/**/*.md").scanSync({ cwd: root }))
      expect(index).toContain(`](/${file.replaceAll("\\", "/")})`);
  });

  test("a link keeps where it leads, as the address of a mirror that is there", async () => {
    const setup = await read("llms/pages/cheatsheet/mobile/setup.md");
    expect(setup).toContain("[Deep Links](/llms/pages/cheatsheet/mobile/links.md)");
    expect(setup).toContain("[Open rustup](https://rustup.rs)");
    expect(await read("llms/pages/docs/intro/quickstart.md")).toContain("](/llms/pages/cheatsheet/mobile/setup.md)");

    const dead: string[] = [];
    for (const file of new Bun.Glob("llms/pages/**/*.md").scanSync({ cwd: root }))
      for (const [, target = ""] of (await read(file)).matchAll(/\]\(\/(llms\/pages\/[^)#\s]+)/g))
        if (!(await Bun.file(path.join(root, target)).exists())) dead.push(`${file} -> ${target}`);
    expect(dead).toEqual([]);
  });

  test("a matrix says in words which columns a row marks", async () => {
    const setup = await read("llms/pages/cheatsheet/mobile/setup.md");
    expect(setup).toMatch(/- sendRaw: .* — Yes: Desktop; No: iPhone, Android, Browser/);
  });
});
