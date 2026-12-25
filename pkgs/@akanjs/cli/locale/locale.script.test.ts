import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { closeSync, openSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { CommandContainer } from "@akanjs/devkit/command";
import { demoFiles, writeWorkspace } from "@akanjs/devkit/executors/clientRuntime.fixture";
import { writeText } from "@akanjs/devkit/test/testHelpers";
import { Logger } from "akanjs/common";
import { LocaleScript } from "./locale.script";

describe("the languages of an app", () => {
  let temp: Awaited<ReturnType<typeof writeWorkspace>>;
  const script = () => CommandContainer.get(LocaleScript);
  const localeFile = () => path.join(temp.root, "apps/demo/lib/__locale/ja.json");
  const statusOf = async () => {
    const printed = spyOn(Logger, "rawLog").mockImplementation(() => undefined);
    try {
      await script().localeStatus(temp.app);
      return printed.mock.calls.map(([line]) => String(line));
    } finally {
      printed.mockRestore();
    }
  };
  const exported = async (options: { screens: boolean }) => {
    const written: string[] = [];
    const write = spyOn(Bun, "write").mockImplementation((async (target: unknown, text: string) => {
      if (target === Bun.stdout) written.push(text);
      return text.length;
    }) as never);
    try {
      await script().exportLocale(temp.app, "ja", options);
      return JSON.parse(written.join("")) as Record<string, string>;
    } finally {
      write.mockRestore();
    }
  };

  beforeAll(async () => {
    const i18n = 'export default { i18n: { defaultLocale: "en", locales: ["en", "ko", "ja"] } };\n';
    temp = await writeWorkspace({ appFiles: { ...demoFiles, "akan.config.ts": i18n }, kept: true });
  }, 60_000);

  afterAll(async () => {
    CommandContainer.clear();
    await rm(temp.root, { recursive: true, force: true });
  });

  test("a language is counted, exported, filled in and counted whole", async () => {
    const [en, , before] = await statusOf();
    expect(en).toMatch(/^en {4}([\d,]+) of \1 texts · ([\d,]+) of \2 API descriptions$/);
    expect(before).toMatch(/^ja {4}0 of [\d,]+ texts · 0 of [\d,]+ API descriptions$/);
    const screens = await exported({ screens: true });
    const every = await exported({ screens: false });
    expect(screens["base.ok"]).toBe("OK");
    expect(Object.keys(every).length).toBeGreaterThan(Object.keys(screens).length);
    await writeText(localeFile(), JSON.stringify(every));
    const [, , after] = await statusOf();
    expect(after).toBe(en?.replace(/^en/, "ja"));
    expect(await exported({ screens: false })).toEqual({});
  }, 60_000);

  test("a failed export leaves standard output to the texts", () => {
    const cli = path.resolve(import.meta.dir, "../index.ts");
    const run = Bun.spawnSync([process.execPath, cli, "export-locale", "demo", "--lang", "fr"], { cwd: temp.root });
    expect(run.exitCode).not.toBe(0);
    expect(run.stdout.toString()).toBe("");
    expect(run.stderr.toString()).toContain('add "fr" there first');
  }, 60_000);

  test("an export into the language's own file is whole, and says that the file was emptied for it", async () => {
    const cli = path.resolve(import.meta.dir, "../index.ts");
    await writeText(localeFile(), '{ "base.ok": "了解" }');
    const output = openSync(localeFile(), "w");
    const run = Bun.spawnSync([process.execPath, cli, "export-locale", "demo", "--lang", "ja"], {
      cwd: temp.root,
      stdout: output,
    });
    closeSync(output);
    expect(run.exitCode).toBe(0);
    expect((await Bun.file(localeFile()).json())["base.ok"]).toBe("OK");
    expect(run.stderr.toString()).toContain("lib/__locale/ja.json was emptied to take this output");
  }, 60_000);

  test("a language the app does not serve is refused", async () => {
    await expect(script().exportLocale(temp.app, "fr", { screens: false })).rejects.toThrow(
      'i18n.locales in apps/demo/akan.config.ts lists en, ko, ja: add "fr" there first',
    );
  });
});
