import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdtempSync, readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { exec, execOrThrow } from "../src/lib/exec.ts";
import {
  keepTree,
  makeRepository,
  packTree,
  pinnedCommit,
  readCommit,
  type TreeFile,
  unpackTree,
} from "../src/lib/git-tree.ts";
import { madeUpCommit } from "./fixtures/made-up-repository.ts";

const folder = () => mkdtempSync(join(tmpdir(), "akan-native-git-tree-"));
const file = (path: string, text: string, mode: TreeFile["mode"] = "100644"): TreeFile => ({
  path,
  mode,
  bytes: new TextEncoder().encode(text),
});
const hashOf = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
const commit = (sha256: string) => ({
  url: "https://git.example/Sdk.git",
  version: "1.0.0",
  revision: "a".repeat(40),
  sha256,
});

test("a commit's files are the same bytes in any order, and come back as they were", () => {
  const files = [file("b/x.swift", "let x = 1\n100644 3 y\n"), file("a b.txt", ""), file("Link", "a b.txt", "120000")];
  const packed = packTree(files);
  expect(hashOf(packed)).toBe(hashOf(packTree(files.toReversed())));
  const back = unpackTree(packed, "Sdk 1.0.0");
  expect(back.map(({ path, mode }) => [path, mode])).toEqual([
    ["Link", "120000"],
    ["a b.txt", "100644"],
    ["b/x.swift", "100644"],
  ]);
  expect(new TextDecoder().decode(back[2]?.bytes)).toBe("let x = 1\n100644 3 y\n");
  expect(() => unpackTree(packed.subarray(0, packed.length - 1), "Sdk 1.0.0")).toThrow("Sdk 1.0.0: its kept files");
  expect(() => unpackTree(new Uint8Array(4), "Sdk 1.0.0")).toThrow("a format this akanjs does not read");
});

test("a commit is read past the attributes that change a checkout or leave files out of an archive", async () => {
  const dir = join(folder(), "Sdk");
  const revision = await madeUpCommit(dir, [
    { path: ".gitattributes", text: "tests export-ignore\n*.swift export-subst text eol=crlf\n" },
    { path: "tests/a.txt", text: "a" },
    { path: "Sdk.swift", text: "// $Format:%H$\n" },
    { path: "run.sh", text: "exit 1\n", isProgram: true },
    { path: "Sdk.h", link: "Public/Sdk.h" },
  ]);
  const { files, submodules } = await readCommit(join(dir, ".git"), revision, "Sdk 1.0.0");
  const texts = Object.fromEntries(
    files.map(({ path, mode, bytes }) => [path, [mode, new TextDecoder().decode(bytes)]]),
  );
  expect(texts).toMatchObject({
    "Sdk.swift": ["100644", "// $Format:%H$\n"],
    "run.sh": ["100755", "exit 1\n"],
    "Sdk.h": ["120000", "Public/Sdk.h"],
    "tests/a.txt": ["100644", "a"],
  });
  expect(submodules).toEqual([]);
});

test("a repository made of them has the one version, which a clone checks out", async () => {
  const dir = folder();
  const files = [
    file('a "quoted\\" name.txt', "1\n\n"),
    file("run.sh", "exit 1\n", "100755"),
    file("Link", "run.sh", "120000"),
  ];
  await makeRepository(join(dir, "Sdk"), "1.0.0", files);
  await execOrThrow(["git", "clone", "-q", "--branch", "1.0.0", join(dir, "Sdk"), join(dir, "clone")], { echo: false });
  expect(readFileSync(join(dir, "clone", 'a "quoted\\" name.txt'), "utf8")).toBe("1\n\n");
  expect(lstatSync(join(dir, "clone", "run.sh")).mode & 0o111).not.toBe(0);
  expect(readlinkSync(join(dir, "clone", "Link"))).toBe("run.sh");
  for (const [i, name] of ["../outside", ".git/config"].entries()) {
    const place = join(dir, `bad-${i}`);
    await makeRepository(place, "1.0.0", [file(name, "x")]).catch(() => {});
    const clone = await exec(["git", "clone", "-q", "--branch", "1.0.0", place, join(dir, "sub", `clone-${i}`)], {
      echo: false,
    });
    expect(clone.code).not.toBe(0);
  }
  expect(existsSync(join(dir, "sub", "outside"))).toBe(false);
});

test("kept files that were changed stop with the package's name, and none is fetched for a wrong hash", async () => {
  const cache = folder();
  const packed = packTree([file("Package.swift", "// 1\n")]);
  const locked = commit(hashOf(packed));
  await keepTree(locked, packed, cache);
  const path = await pinnedCommit(locked, cache);
  expect(new Uint8Array(readFileSync(path))).toEqual(packed);
  writeFileSync(path, packTree([file("Package.swift", "// 2\n")]));
  expect(String(await pinnedCommit(locked, cache).catch(String))).toContain(
    "https://git.example/Sdk.git 1.0.0 changed in the cache",
  );
});
