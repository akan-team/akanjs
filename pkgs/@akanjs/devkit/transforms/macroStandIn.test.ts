import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { WorkspacePathCheck } from "../context/doctor/workspacePathCheck";
import { AppExecutor } from "../executors/appExecutor";
import { MacroStandIn } from "./macroStandIn";
import { ServerFetchRewrites } from "./serverFetchRewrites";
import { SignalDescriptors } from "./signalDescriptors";

const { HOME, USERPROFILE } = process.env;
let dir: string;

const setHome = (home: string | undefined) => {
  if (home === undefined) delete process.env.HOME;
  else process.env.HOME = home;
};

const write = async (file: string, text: string) => {
  await mkdir(path.dirname(file), { recursive: true });
  await Bun.write(file, text);
  return file;
};

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "akan-macro-stand-in-"));
  setHome(path.join(dir, "home"));
});

afterEach(async () => {
  setHome(HOME);
  if (USERPROFILE !== undefined) process.env.USERPROFILE = USERPROFILE;
  await rm(dir, { recursive: true, force: true });
});

describe("MacroStandIn", () => {
  const source = `${SignalDescriptors.wholeMacroImport}\nconsole.info(getSerializedSignal());\n`;
  const outputOf = async (entry: string) => {
    const result = await Bun.build({ entrypoints: [entry], throw: false });
    return result.success ? await result.outputs[0]?.text() : null;
  };

  test("a macro under a folder with an apostrophe loads through its stand-in, and not without", async () => {
    const lib = path.join(dir, "Kim's work", "apps", "demo", "lib");
    await write(path.join(lib, "word.ts"), 'export const word = "from the macro";\n');
    await write(
      path.join(lib, "sig.ts"),
      'import { word } from "./word";\nexport const getSerializedSignal = () => word;\n',
    );
    const entry = path.join(lib, "useClient.ts");

    await write(entry, source);
    expect(await outputOf(entry)).toBeNull();

    await write(entry, await MacroStandIn.rename(source, entry));
    expect(await outputOf(entry)).toContain('console.info("from the macro")');
  });

  test("any other folder keeps the import as written, and no file is written for it", async () => {
    const entry = path.join(dir, "ws (1) [x]", "lib", "useClient.ts");
    expect(await MacroStandIn.rename(source, entry)).toBe(source);
    expect(await Bun.file(path.join(dir, "home")).exists()).toBe(false);
    expect([...new Bun.Glob("**/*").scanSync({ cwd: dir, dot: true })]).toEqual([]);
  });

  test("the server rewrite reads a renamed file as it reads the one of the template", async () => {
    const whole = path.join(dir, "Kim's work", "apps", "demo", "lib", "useClient.ts");
    const piece = path.join(path.dirname(whole), "__client", "order.fetch.ts");
    const pieceSource = `${SignalDescriptors.pieceMacroImport}\nexport const loaded = getSerializedSignalOf("order");\n`;
    for (const [file, text] of [
      [whole, source],
      [piece, pieceSource],
    ] as const) {
      const renamed = await MacroStandIn.rename(text, file);
      expect(renamed).not.toBe(text);
      expect(MacroStandIn.undone(renamed, file)).toBe(text);
      expect(ServerFetchRewrites.transform(renamed, file)).toBe(ServerFetchRewrites.transform(text, file));
    }
  });

  test("with an apostrophe in the home folder too, the build and the doctor say to move the workspace", async () => {
    const root = path.join(dir, "Kim's work");
    const reported = () => {
      const findings: { severity: string; message: string }[] = [];
      WorkspacePathCheck.run(root, { push: (finding) => void findings.push(finding) });
      return findings;
    };

    expect(MacroStandIn.refusalOf(root)).toBeNull();
    expect(reported()).toMatchObject([{ severity: "warning", message: expect.stringContaining("Akan builds here") }]);

    setHome(path.join(dir, "O'Brien"));
    expect(MacroStandIn.refusalOf(root)).toContain("Move the workspace to a folder without one");
    expect(reported()).toMatchObject([{ severity: "error", message: MacroStandIn.refusalOf(root) }]);
    const app = { workspace: { workspaceRoot: root } } as AppExecutor;
    const prepared = AppExecutor.prototype.prepareCommand.call(app, "build");
    await expect(prepared).rejects.toThrow("Move the workspace to a folder without one");
    expect(MacroStandIn.refusalOf(path.join(dir, "work"))).toBeNull();
  });
});
