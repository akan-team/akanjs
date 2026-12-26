import { describe, expect, setDefaultTimeout, test } from "bun:test";
import path from "node:path";
import { commit, git, subspaceMirrors } from "./subspaceMirror.fixture";

setDefaultTimeout(60_000);

const { makeMirror } = subspaceMirrors();

const makePushed = async (name: string) => {
  const mirror = await makeMirror(name);
  const push = async () => await mirror.subspace.push("develop", { verify: false });
  expect((await push()).outcome).toBe("pushed");
  const listOf = async (root: string, revision: string, dir = ".") =>
    (await git(root, ["ls-tree", "-r", "-z", revision, "--", dir])).split("\0").filter((entry) => !!entry);
  const theirs = async (dir?: string) => await listOf(mirror.bareRoot, "develop", dir);
  const ours = async (dir?: string) => await listOf(mirror.wsRoot, "HEAD", dir);
  return { ...mirror, app: `apps/${name}-served`, push, theirs, ours };
};

/** Commits what no disk need hold, a mode or a path, and has git write it as the settings of `root` allow. */
const commitEntry = async (root: string, mode: string, file: string, content: string) => {
  const source = path.join(root, ".git/fixture-blob");
  await Bun.write(source, content);
  const blob = (await git(root, ["hash-object", "-w", "--no-filters", source])).trim();
  await git(root, ["update-index", "--add", "--cacheinfo", `${mode},${blob},${file}`]);
  await git(root, ["commit", "--quiet", "-m", file]);
  await git(root, ["checkout", "--", file]);
};

describe("what a push writes of the workspace's commit", () => {
  for (const [disk, name, holdsModes] of [
    ["this system's disk", "native", true],
    ["a disk that holds no link and no executable bit", "plain", false],
  ] as const)
    test(`names, links and modes arrive over ${disk}`, async () => {
      const { wsRoot, app, push, theirs, ours } = await makePushed(name);
      if (!holdsModes)
        for (const root of [wsRoot, path.join(wsRoot, ".akan/subspace/acme")])
          for (const key of ["core.symlinks", "core.fileMode"]) await git(root, ["config", key, "false"]);
      await commit(wsRoot, "names", {
        [`${app}/public/한글 이름.txt`]: "composed\n",
        [`${app}/public/${"분해".normalize("NFD")}.txt`]: "decomposed\n",
        [`${app}/public/[lang] (x) & 'y'.txt`]: "signs\n",
      });
      await commitEntry(wsRoot, "100755", `${app}/public/run.sh`, "echo hi\n");
      await commitEntry(wsRoot, "120000", `${app}/public/file-link`, "run.sh");
      await commitEntry(wsRoot, "120000", `${app}/public/folder-link`, "../lib");
      await commitEntry(wsRoot, "120000", `${app}/public/outside-link`, "../../../../nowhere");

      expect((await push()).outcome).toBe("pushed");

      expect(await theirs(`${app}/public`)).toEqual(await ours(`${app}/public`));
      expect((await push()).outcome).toBe("skipped");
    });

  test("export-ignore holds a file or a folder back, and a file is shipped as it is stored", async () => {
    const { wsRoot, bareRoot, app, push, theirs } = await makePushed("held");
    const rules = ["private.txt export-ignore", `/${app}/public/drafts export-ignore`, "/docs/inside/ export-ignore"];
    await commit(wsRoot, "held back", {
      ".gitattributes": `${[...rules, "version.txt export-subst"].join("\n")}\n`,
      [`${app}/public/private.txt`]: "ours\n",
      [`${app}/public/drafts/deep/one.txt`]: "ours\n",
      [`${app}/public/version.txt`]: "$Format:%s$\n",
      "docs/inside/plan.md": "ours\n",
      "docs/open.md": "theirs\n",
      "infra/apps/another-customer.yaml": "ours\n",
      "infra/chart.yaml": "theirs\n",
    });

    expect((await push()).outcome).toBe("pushed");

    const names = (await theirs()).map((entry) => entry.split("\t")[1]);
    expect(names.filter((file) => /private\.txt|drafts|inside|another-customer/.test(file ?? ""))).toEqual([]);
    expect(names).toEqual(expect.arrayContaining(["docs/open.md", "infra/chart.yaml", `${app}/public/version.txt`]));
    expect(await git(bareRoot, ["show", `develop:${app}/public/version.txt`])).toBe("$Format:%s$\n");
  });

  test("the record of the push arrives past a .gitignore that names every akan.*.json", async () => {
    const mirror = await makeMirror("ignored");
    await commit(mirror.wsRoot, "ignored", { ".gitignore": "**/.akan\nnode_modules\n**/akan.*.json\n" });

    expect((await mirror.subspace.push("develop", { verify: false })).outcome).toBe("pushed");

    expect(await git(mirror.bareRoot, ["ls-tree", "--name-only", "develop"])).toContain("akan.subspace.json");
    expect((await mirror.subspace.status("develop")).anchor.commit).toBe(
      (await git(mirror.bareRoot, ["rev-parse", "develop"])).trim(),
    );
  });

  test("a path over 260 characters arrives", async () => {
    const { wsRoot, app, push, theirs, ours } = await makePushed("deep");
    await git(wsRoot, ["config", "core.longpaths", "true"]);
    const folders = Array.from({ length: 8 }, (_, idx) => `a-folder-with-a-long-name-${idx}`);
    await commitEntry(wsRoot, "100644", `${app}/public/${folders.join("/")}/file.txt`, "deep\n");

    expect((await push()).outcome).toBe("pushed");
    expect(await theirs(`${app}/public`)).toEqual(await ours(`${app}/public`));
    expect((await push()).outcome).toBe("skipped");
  });
});
