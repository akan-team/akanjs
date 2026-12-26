import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileServing } from "../src/serving.ts";

const root = realpathSync(mkdtempSync(join(tmpdir(), "akan-native-serving-")));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const file = (name: string) => {
  const path = join(root, name);
  writeFileSync(path, "%PDF");
  return path;
};

const serving = () => {
  const route = new Map<string, string>();
  const served = new Map<string, string | null>();
  const files = fileServing(
    {
      register: (id, path) => void route.set(id, path),
      unregister: (id) => route.delete(id),
    },
    [{ root: join(root, "app"), except: [join(root, "app", "files")] }],
    served,
  );
  return { ...files, route, served };
};

describe("what a release deletes", () => {
  test("a copy the plugin made goes with its FileRef", () => {
    const { registerFile, releaseFile, route, served } = serving();
    const path = file("receipt.pdf");
    const ref = registerFile(path, "application/pdf", { temporary: true });
    expect(ref).toEqual({ url: expect.stringMatching(/\.pdf$/), mime: "application/pdf", size: 4 });
    expect([...route.values()]).toEqual([path]);
    expect(releaseFile(`app://localhost${ref.url}`)).toBe(true);
    expect(existsSync(path)).toBe(false);
    expect([route.size, served.size]).toEqual([0, 0]);
    expect(releaseFile(ref.url)).toBe(false);
  });

  test("any other file stays: the person's own, or one the app wrote", () => {
    const { registerFile, releaseFile } = serving();
    const path = file("mine.pdf");
    expect(releaseFile(registerFile(path, "application/pdf").url)).toBe(true);
    expect(existsSync(path)).toBe(true);
  });

  test("a copy that is gone already, and an address of nobody", () => {
    const { registerFile, releaseFile } = serving();
    const path = file("gone.pdf");
    const { url } = registerFile(path, "application/pdf", { temporary: true });
    rmSync(path);
    expect(releaseFile(url)).toBe(true);
    expect(releaseFile("https://example.com/__akan_native/file/x")).toBe(false);
  });

  test("the app's own storage is never served, but the folder it writes to is", () => {
    const { registerFile } = serving();
    mkdirSync(join(root, "app", "files"), { recursive: true });
    expect(() => registerFile(file(join("app", "secrets.db")), "application/octet-stream")).toThrow("own storage");
    expect(registerFile(file(join("app", "files", "note.txt")), "text/plain").size).toBe(4);
    expect(() => registerFile(join(root, "app"), "text/plain")).toThrow("not a file");
  });
});
