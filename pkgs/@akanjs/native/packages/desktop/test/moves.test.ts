import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { exchangeFolders, moveFolders } from "../src/moves.ts";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const folders = () => {
  const root = mkdtempSync(join(tmpdir(), "akan-native-moves-"));
  roots.push(root);
  const [app, next, old] = [join(root, "앱 App"), join(root, "update", "App"), join(root, "앱 App.previous")];
  for (const [path, name] of [
    [app, "running"],
    [next, "next"],
  ] as const) {
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, "name"), name);
  }
  const nameIn = (path: string) => (existsSync(join(path, "name")) ? readFileSync(join(path, "name"), "utf8") : null);
  return {
    app,
    next,
    old,
    names: () => [nameIn(app), nameIn(next), nameIn(old)],
    replace: [
      [app, old],
      [next, app],
    ] as [string, string][],
  };
};

describe.skipIf(process.platform === "win32")("moving app folders", () => {
  test("two folders are exchanged in one step, and a missing one leaves the other where it is", () => {
    const { app, next, old, names } = folders();
    expect(exchangeFolders(app, next)).toBe(true);
    expect(names()).toEqual(["next", "running", null]);
    expect(exchangeFolders(app, old)).toBe(false);
    expect(names()).toEqual(["next", "running", null]);
  });

  test("an app is replaced through the exchange where the system has it, and by two renames where it refuses", () => {
    for (const exchange of [exchangeFolders, () => false]) {
      const { names, replace } = folders();
      moveFolders(replace, exchange);
      expect(names()).toEqual(["next", null, "running"]);
    }
  });

  test("a rename that fails leaves the running app at its path and the other where it was", () => {
    for (const exchange of [exchangeFolders, () => false]) {
      const { app, next, names } = folders();
      const nowhere = join(app, "..", "missing", "App");
      expect(() =>
        moveFolders(
          [
            [app, nowhere],
            [next, app],
          ],
          exchange,
        ),
      ).toThrow("ENOENT");
      expect(names()).toEqual(["running", "next", null]);
    }
    const { app, old, next, names } = folders();
    expect(() =>
      moveFolders([
        [app, old],
        [join(next, "missing"), app],
      ]),
    ).toThrow("ENOENT");
    expect(names()).toEqual(["running", "next", null]);
  });

  test("a replaced app another start of the app moved on already is no failure", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
      const { app, next, names, replace } = folders();
      let calls = 0;
      moveFolders(replace, (one, other) => {
        if (++calls > 1) return false;
        const exchanged = exchangeFolders(one, other);
        rmSync(next, { recursive: true });
        return exchanged;
      });
      expect(names()).toEqual(["next", null, null]);
      expect(existsSync(app)).toBe(true);
    } finally {
      warn.mockRestore();
    }
  });

  //? macOS 15 refuses to rename a folder its user may not write in, and macOS 26 and Linux rename it.
  const renamesReadOnlyFolders = () => {
    const { app, old } = folders();
    chmodSync(app, 0o555);
    try {
      renameSync(app, old);
      return true;
    } catch {
      return false;
    } finally {
      chmodSync(existsSync(old) ? old : app, 0o755);
    }
  };

  test("an app folder this user may not write in is replaced, or keeps running where the system refuses", () => {
    const { app, old, names, replace } = folders();
    chmodSync(app, 0o555);
    try {
      if (renamesReadOnlyFolders()) {
        moveFolders(replace);
        expect(names()).toEqual(["next", null, "running"]);
      } else {
        expect(() => moveFolders(replace)).toThrow("EACCES");
        expect(names()).toEqual(["running", "next", null]);
      }
    } finally {
      chmodSync(existsSync(old) ? old : app, 0o755);
    }
  });

  test.skipIf(process.getuid?.() === 0)(
    "a folder that turned read-only since the download keeps the running app",
    () => {
      const { app, names, replace } = folders();
      chmodSync(dirname(app), 0o555);
      try {
        expect(() => moveFolders(replace)).toThrow("EACCES");
        expect(names()).toEqual(["running", "next", null]);
      } finally {
        chmodSync(dirname(app), 0o755);
      }
    },
  );
});
