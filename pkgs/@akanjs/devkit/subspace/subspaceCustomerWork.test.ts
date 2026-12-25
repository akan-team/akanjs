import { describe, expect, setDefaultTimeout, spyOn, test } from "bun:test";
import { chmod, mkdir, readlink, rename, rm, stat, symlink } from "node:fs/promises";
import path from "node:path";
import { keepsModeBits } from "akanjs/server/lifecycle/hostPlatform";
import { WorkspaceExecutor } from "../executors";
import { FileSys } from "../util/fileSys";
import { Subspace } from "./subspace";
import { SubspaceClone } from "./subspaceClone";
import { SubspaceConfig } from "./subspaceConfig";
import { git, subspaceMirrors } from "./subspaceMirror.fixture";
import { SubspaceReport } from "./subspaceReport";

setDefaultTimeout(60_000);

const { makeMirror, cloneSubspace } = subspaceMirrors();

type Files = { [file: string]: string | Uint8Array | null };

const change = async (root: string, files: Files) => {
  for (const [file, content] of Object.entries(files)) {
    const target = path.join(root, file);
    if (content === null) await rm(target);
    else {
      await mkdir(path.dirname(target), { recursive: true });
      await Bun.write(target, content);
    }
  }
};

const commit = async (root: string, subject: string, files: Files = {}) => {
  await change(root, files);
  await git(root, ["add", "-A"]);
  await git(root, ["commit", "--quiet", "-m", subject]);
};

const headOf = async (root: string, rev = "HEAD") => (await git(root, ["rev-parse", rev])).trim();
const showOf = async (bareRoot: string, file: string) => await git(bareRoot, ["show", `develop:${file}`]);

/** A workspace that has pushed once, the customer's checkout of what it pushed, and the app the subspace carries. */
const makeServed = async (name: string) => {
  const mirror = await makeMirror(`${name}-served`, `${name}-private`, `${name}-kit`);
  const app = `apps/${name}-served`;
  const lib = `libs/${name}-kit`;
  await commit(mirror.wsRoot, "three lines", { [`${app}/lib/task/task.service.ts`]: "one\ntwo\nthree\nfour\nfive\n" });
  const push = async (overwrite?: string) =>
    await mirror.subspace.push("develop", { verify: false, ...(overwrite ? { overwrite } : {}) });
  expect((await push()).outcome).toBe("pushed");
  const customer = await cloneSubspace(mirror.workRoot, mirror.bareRoot, "customer");
  const customerPush = async (subject: string, files: Files = {}, args: string[] = []) => {
    await commit(customer, subject, files);
    await git(customer, ["push", "--quiet", ...args, "origin", "develop"]);
    return await headOf(customer);
  };
  return { ...mirror, app, lib, customer, customerPush, push, service: `${app}/lib/task/task.service.ts` };
};

/** A second checkout of the workspace, as another developer would have it. */
const otherCheckout = async (workRoot: string, wsRoot: string, revision: string) => {
  const root = path.join(workRoot, "other");
  await git(workRoot, ["clone", "--quiet", wsRoot, root]);
  await git(root, ["checkout", "--quiet", "-B", "develop", revision]);
  await mkdir(path.join(root, "node_modules/akanjs"), { recursive: true });
  await Bun.write(
    path.join(root, "node_modules/akanjs/package.json"),
    Bun.file(path.join(wsRoot, "node_modules/akanjs/package.json")),
  );
  const workspace = WorkspaceExecutor.fromRoot({ workspaceRoot: root, repoName: `other-${path.basename(workRoot)}` });
  const config = await SubspaceConfig.from(workspace);
  const declaration = config?.subspaces[0];
  if (!config || !declaration) throw new Error("fixture config missing");
  return { root, subspace: new Subspace(workspace, config, declaration) };
};

describe("a push never undoes what the customer committed", () => {
  test("refuses while the subspace holds commits nobody pulled, and leaves it as it was", async () => {
    const { wsRoot, bareRoot, customerPush, push, subspace, app, service } = await makeServed("unpulled");
    const tip = await customerPush("customer hotfix", {
      [service]: "one\ntwo\nthree\nfour\nFIVE\n",
      [`${app}/lib/task/task.store.ts`]: "export {};\n",
    });
    await commit(wsRoot, "our own work", { [service]: "ONE\ntwo\nthree\nfour\nfive\n" });

    const result = await push();

    expect(result.outcome).toBe("refused");
    expect(result.undone).toEqual([service, `${app}/lib/task/task.store.ts`]);
    expect(result.reason).toContain("customer hotfix");
    expect(result.reason).toContain("akan subspace pull acme");
    expect(result.reason).toContain(`akan subspace push acme --overwrite ${tip.slice(0, 12)}`);
    expect(await headOf(bareRoot, "develop")).toBe(tip);
    expect((await subspace.status("develop")).anchor.incoming.map(({ subject }) => subject)).toEqual([
      "customer hotfix",
    ]);
  });

  test("goes on once the pull is committed, with the work of both sides in the subspace", async () => {
    const { wsRoot, bareRoot, customerPush, push, subspace, service } = await makeServed("settled");
    await customerPush("customer hotfix", { [service]: "one\ntwo\nthree\nfour\nFIVE\n" });
    await commit(wsRoot, "our own work", { [service]: "ONE\ntwo\nthree\nfour\nfive\n" });

    await subspace.pull("develop");
    await commit(wsRoot, "pulled");

    expect((await push()).outcome).toBe("pushed");
    expect(await showOf(bareRoot, service)).toBe("ONE\ntwo\nthree\nfour\nFIVE\n");
  });

  test("goes on when the workspace changed the pulled lines again in a later commit", async () => {
    const { wsRoot, bareRoot, customerPush, push, subspace, service } = await makeServed("moved");
    await customerPush("customer hotfix", { [service]: "one\ntwo\nTHREE\nfour\nfive\n" });
    await subspace.pull("develop");
    await commit(wsRoot, "pulled");
    await commit(wsRoot, "reworked", { [service]: "one\ntwo\n3\nfour\nfive\n" });

    expect((await push()).outcome).toBe("pushed");
    expect(await showOf(bareRoot, service)).toBe("one\ntwo\n3\nfour\nfive\n");
  });

  test("refuses when the pulled changes were thrown away", async () => {
    const { wsRoot, bareRoot, customerPush, push, subspace, service } = await makeServed("dropped");
    const tip = await customerPush("customer hotfix", { [service]: "one\ntwo\nTHREE\nfour\nfive\n" });
    await subspace.pull("develop");
    await git(wsRoot, ["reset", "--quiet", "--hard"]);
    await commit(wsRoot, "our own work", { [service]: "one\ntwo\n3\nfour\nfive\n" });

    expect((await push()).undone).toEqual([service]);
    expect(await headOf(bareRoot, "develop")).toBe(tip);
  });

  test("refuses from a checkout that lacks the workspace commit another one pulled into and pushed", async () => {
    const { wsRoot, workRoot, bareRoot, customerPush, push, subspace, service } = await makeServed("behind");
    const before = await headOf(wsRoot);
    await customerPush("customer hotfix", { [service]: "one\ntwo\nTHREE\nfour\nfive\n" });
    await subspace.pull("develop");
    await commit(wsRoot, "pulled");
    await commit(wsRoot, "reworked", { [service]: "one\ntwo\nTHREE!\nfour\nfive\n" });
    expect((await push()).outcome).toBe("pushed");
    const tip = await headOf(bareRoot, "develop");

    const other = await otherCheckout(workRoot, wsRoot, before);
    await commit(other.root, "elsewhere", { [service]: "ONE\ntwo\nthree\nfour\nfive\n" });
    const result = await other.subspace.push("develop", { verify: false });

    expect(result.outcome).toBe("refused");
    expect(result.reason).toContain("is not in this checkout");
    expect(await headOf(bareRoot, "develop")).toBe(tip);

    await git(other.root, ["reset", "--quiet", "--hard", "origin/develop"]);
    await commit(other.root, "on top", { [service]: "ONE\ntwo\nTHREE!\nfour\nfive\n" });
    expect((await other.subspace.push("develop", { verify: false })).outcome).toBe("pushed");
  });

  test("refuses when the customer folded their change into the last push and rewrote the branch", async () => {
    const { wsRoot, bareRoot, customer, push, service } = await makeServed("amended");
    await change(customer, { [service]: "one\ntwo\nTHREE\nfour\nfive\n" });
    await git(customer, ["commit", "--quiet", "--amend", "--no-edit", "-a"]);
    await git(customer, ["push", "--quiet", "--force", "origin", "develop"]);
    const tip = await headOf(customer);
    await commit(wsRoot, "our own work", { [service]: "one\ntwo\n3\nfour\nfive\n" });

    const result = await push();

    expect(result.outcome).toBe("refused");
    expect(result.undone).toContain(service);
    expect(result.reason).toContain("rewritten");
    expect(await headOf(bareRoot, "develop")).toBe(tip);
  });

  test("finds what the customer folded into a later push, and pull brings it", async () => {
    const { wsRoot, customer, push, subspace, service, app } = await makeServed("folded");
    await commit(wsRoot, "second", { [`${app}/lib/task/task.store.ts`]: "export {};\n" });
    expect((await push()).outcome).toBe("pushed");
    await git(customer, ["pull", "--quiet", "origin", "develop"]);
    await change(customer, { [service]: "one\ntwo\nTHREE\nfour\nfive\n" });
    await git(customer, ["commit", "--quiet", "--amend", "--no-edit", "-a"]);
    await git(customer, ["push", "--quiet", "--force", "origin", "develop"]);

    expect((await push()).undone).toEqual([service]);
    expect((await subspace.pull("develop")).applied).toEqual([service]);
    await commit(wsRoot, "pulled");
    expect(await FileSys.readText(path.join(wsRoot, service))).toBe("one\ntwo\nTHREE\nfour\nfive\n");
    expect(["pushed", "skipped"]).toContain((await push()).outcome);
  });

  test("refuses when the customer rebased the last push on top of a commit of theirs", async () => {
    const { wsRoot, customer, push, service, app } = await makeServed("rebased");
    const store = `${app}/lib/task/task.store.ts`;
    await commit(wsRoot, "second", { [store]: "export {};\n" });
    expect((await push()).outcome).toBe("pushed");
    await commit(customer, "under the push", { [service]: "one\ntwo\nTHREE\nfour\nfive\n" });
    await git(customer, ["fetch", "--quiet", "origin"]);
    await git(customer, ["cherry-pick", "origin/develop"]);
    await git(customer, ["push", "--quiet", "--force", "origin", "develop"]);

    expect((await push()).undone).toEqual([service]);
  });

  test("ships over commits that touch only what a push leaves alone", async () => {
    const { wsRoot, bareRoot, customerPush, push, service, app } = await makeServed("apart");
    await customerPush("our own files", {
      "README.md": "ours\n",
      "akan.config.ts": "export default { pipeline: {} };\n",
      "docs/안내.md": "ours\n",
      [`${app}/env/env.server.debug.ts`]: "export const env = { ours: 1 };\n",
    });
    await commit(wsRoot, "our own work", { [service]: "ONE\ntwo\nthree\nfour\nfive\n" });

    expect((await push()).outcome).toBe("pushed");
    expect(await showOf(bareRoot, "README.md")).toBe("ours\n");
    expect(await showOf(bareRoot, "akan.config.ts")).toContain("pipeline");
    expect(await showOf(bareRoot, "docs/안내.md")).toBe("ours\n");
    expect(await showOf(bareRoot, `${app}/env/env.server.debug.ts`)).toContain("ours");
  });

  test("names what pull leaves alone: a root file, an app of theirs, a switch file, an excluded folder", async () => {
    const { customerPush, push, subspace, app } = await makeServed("aside");
    const files = {
      "AGENTS.md": "# Ours\n",
      [`${app}/env/env.server.ts`]: "export const env = { ours: 1 };\n",
      "apps/theirs/akan.config.ts": "export default {};\n",
      "benchmarks/theirs.ts": "export {};\n",
    };
    const tip = await customerPush("beside the slice", files);

    const result = await push();
    expect(result.undone).toEqual(Object.keys(files).sort());
    expect(result.reason).toContain("by hand");
    const pulled = await subspace.pull("develop");
    expect(pulled.applied).toEqual([]);
    expect(pulled.ignored.sort()).toEqual(Object.keys(files).sort());
    expect(SubspaceReport.pullResult(pulled)).toContain("  benchmarks/theirs.ts");

    expect((await push(tip.slice(0, 12))).outcome).toBe("pushed");
  });

  test("refuses to drop a library edit that pull held back, and takes it once adopted", async () => {
    const { wsRoot, bareRoot, customerPush, push, subspace, lib } = await makeServed("held");
    await customerPush("lib tweak", { [`${lib}/common/helper.ts`]: "export const helper = 99;\n" });
    await subspace.pull("develop");

    const refused = await push();
    expect(refused.undone).toEqual([`${lib}/common/helper.ts`]);
    expect(refused.reason).toContain("--adopt-libs");

    await subspace.pull("develop", { adoptLibs: true });
    await commit(wsRoot, "adopted");
    expect((await push()).outcome).toBe("pushed");
    expect(await showOf(bareRoot, `${lib}/common/helper.ts`)).toContain("99");
  });

  test("--overwrite takes the newest commit alone, so a later one is never dropped unseen", async () => {
    const { wsRoot, bareRoot, customerPush, push, service, app } = await makeServed("named");
    const seen = await customerPush("seen", { [service]: "one\ntwo\nTHREE\nfour\nfive\n" });
    const tip = await customerPush("not seen", { [`${app}/lib/task/task.store.ts`]: "export {};\n" });
    await commit(wsRoot, "our own work", { [service]: "one\ntwo\n3\nfour\nfive\n" });

    const stale = await push(seen.slice(0, 12));
    expect(stale.outcome).toBe("refused");
    expect(stale.reason).toContain(`--overwrite ${tip.slice(0, 12)}`);
    expect(await headOf(bareRoot, "develop")).toBe(tip);

    const result = await push(tip.slice(0, 12));
    expect(result.outcome).toBe("pushed");
    expect(result.undone).toEqual([service, `${app}/lib/task/task.store.ts`]);
    expect(SubspaceReport.pushResults([result])).toContain("replaced 2 file(s)");
    expect(await headOf(bareRoot, "develop~1")).toBe(tip);
  });

  test("refuses when the customer pushes while the push is on its way, and the next one says what came", async () => {
    const { wsRoot, bareRoot, customerPush, push, service } = await makeServed("raced");
    await commit(wsRoot, "our own work", { [service]: "ONE\ntwo\nthree\nfour\nfive\n" });
    const { commit: commitClone } = SubspaceClone.prototype;
    let tip = "";
    const racing = spyOn(SubspaceClone.prototype, "commit").mockImplementation(async function (
      this: SubspaceClone,
      ...args
    ) {
      tip = await customerPush("in between", { [service]: "one\ntwo\nthree\nfour\nFIVE\n" });
      return await commitClone.apply(this, args);
    });
    try {
      const result = await push();
      expect(result.outcome).toBe("refused");
      expect(result.reason).toContain("while this push ran");
    } finally {
      racing.mockRestore();
    }
    expect(await headOf(bareRoot, "develop")).toBe(tip);
    expect((await push()).undone).toEqual([service]);
    expect(await headOf(bareRoot, "develop")).toBe(tip);
  });

  test("refuses when the customer pushes between the look at the branch and the clone", async () => {
    const { wsRoot, bareRoot, customerPush, push, service } = await makeServed("gap");
    await commit(wsRoot, "our own work", { [service]: "ONE\ntwo\nthree\nfour\nfive\n" });
    const { open } = SubspaceClone;
    let tip = "";
    const racing = spyOn(SubspaceClone, "open").mockImplementation(async (...args) => {
      tip = await customerPush("in between", { [service]: "one\ntwo\nthree\nfour\nFIVE\n" });
      return await open(...args);
    });
    try {
      expect((await push()).outcome).toBe("refused");
    } finally {
      racing.mockRestore();
    }
    expect(await headOf(bareRoot, "develop")).toBe(tip);
  });

  test("goes to the repository the workspace declares now, not to the one its clone was made from", async () => {
    const { workRoot, wsRoot, workspace, bareRoot, service } = await makeServed("moving");
    const movedRoot = path.join(workRoot, "moved.git");
    await git(workRoot, ["clone", "--quiet", "--bare", bareRoot, movedRoot]);
    const before = await headOf(bareRoot, "develop");
    await commit(wsRoot, "our own work", { [service]: "ONE\ntwo\nthree\nfour\nfive\n" });

    const declaration = { name: "acme", repo: "../moved.git", apps: ["moving-served"] };
    const config = new SubspaceConfig({ pushableBranches: ["develop"], subspaces: [declaration] });
    const result = await new Subspace(workspace, config, declaration).push("develop", { verify: false });

    expect(result.outcome).toBe("pushed");
    expect(await showOf(movedRoot, service)).toBe("ONE\ntwo\nthree\nfour\nfive\n");
    expect(await headOf(bareRoot, "develop")).toBe(before);
  });

  test("a first push names the files it would replace, and none when it would replace none", async () => {
    const { workRoot, bareRoot, subspace } = await makeMirror("first-served", "first-private", "first-kit");
    const customer = await cloneSubspace(workRoot, bareRoot, "customer");
    await commit(customer, "an app of their own", {
      "bunfig.toml": "ours\n",
      "apps/first-served/lib/own.ts": "export {};\n",
    });
    await git(customer, ["push", "--quiet", "origin", "develop"]);
    const tip = await headOf(customer);

    const result = await subspace.push("develop", { verify: false });
    expect(result.outcome).toBe("refused");
    expect(result.undone).toEqual(["apps/first-served/lib/own.ts", "bunfig.toml"]);
    expect(result.reason).toContain("never received a push");
    expect(await headOf(bareRoot, "develop")).toBe(tip);

    expect((await subspace.push("develop", { verify: false, overwrite: tip })).outcome).toBe("pushed");
    expect(await showOf(bareRoot, "README.md")).toBe("subspace\n");
  });

  test("a subspace whose last push came from an older akan is still read from it", async () => {
    const { wsRoot, bareRoot, customer, customerPush, push, subspace, service } = await makeServed("older");
    const anchorPath = path.join(customer, SubspaceClone.anchorFile);
    const { contentHash, ...older } = (await FileSys.readJson(anchorPath)) as { contentHash: string };
    expect(contentHash).toMatch(/^[0-9a-f]{64}$/);
    await FileSys.writeJson(anchorPath, older);
    await git(customer, ["commit", "--quiet", "--amend", "--no-edit", "-a"]);
    await git(customer, ["push", "--quiet", "--force", "origin", "develop"]);

    expect((await subspace.status("develop")).anchor).toEqual({ commit: await headOf(customer), incoming: [] });
    await customerPush("customer hotfix", { [service]: "one\ntwo\nTHREE\nfour\nfive\n" });
    expect((await push()).undone).toEqual([service]);
    await subspace.pull("develop");
    await commit(wsRoot, "pulled", { [service]: "ONE\ntwo\nTHREE\nfour\nfive\n" });
    expect((await push()).outcome).toBe("pushed");
    expect(await showOf(bareRoot, service)).toBe("ONE\ntwo\nTHREE\nfour\nfive\n");
  });

  test("a customer's commit that rewrites akan.subspace.json does not pass for a push", async () => {
    const { customer, customerPush, push, subspace, service } = await makeServed("formatted");
    const anchorPath = path.join(customer, SubspaceClone.anchorFile);
    await customerPush("customer hotfix", { [service]: "one\ntwo\nTHREE\nfour\nfive\n" });
    await customerPush("format", { [SubspaceClone.anchorFile]: (await FileSys.readText(anchorPath)).trim() });

    expect((await subspace.status("develop")).anchor.incoming.map(({ subject }) => subject)).toEqual([
      "format",
      "customer hotfix",
    ]);
    expect((await push()).undone).toEqual([service]);
  });

  test("a merge in the subspace hides no commit of the merged branch", async () => {
    const { customer, push, service, app } = await makeServed("merged");
    await git(customer, ["checkout", "--quiet", "-b", "feature"]);
    await commit(customer, "on a branch", { [service]: "one\ntwo\nTHREE\nfour\nfive\n" });
    await git(customer, ["checkout", "--quiet", "develop"]);
    await commit(customer, "beside it", { [`${app}/lib/task/task.store.ts`]: "export {};\n" });
    await git(customer, ["merge", "--quiet", "--no-edit", "feature"]);
    await git(customer, ["push", "--quiet", "origin", "develop"]);

    expect((await push()).undone).toEqual([service, `${app}/lib/task/task.store.ts`]);
  });
});

const picture = Uint8Array.from({ length: 2_000 }, (_, idx) => (idx * 7) % 256);

describe("pull brings every kind of file", () => {
  test("a picture, a font and every file name arrive byte for byte, and the next push ships them back", async () => {
    const { wsRoot, bareRoot, customerPush, push, subspace, app, service } = await makeServed("bytes");
    const files: { [file: string]: string | Uint8Array } = {
      [service]: "one\ntwo\nTHREE\nfour\nfive\n",
      [`${app}/public/logo.png`]: picture,
      [`${app}/public/안내.txt`]: "안녕하세요\n",
      [`${app}/public/안내 그림.png`]: picture.toReversed(),
      [`${app}/public/with space.txt`]: "space\n",
      [`${app}/public/-dash.txt`]: "dash\n",
      [`${app}/public/euc-kr.txt`]: Uint8Array.from([0xb0, 0xa1, 0x0a, 0xb3, 0xaa, 0x0a]),
      [`${app}/public/no-newline.txt`]: "no newline",
      [`${app}/public/empty.txt`]: "",
      [`${app}/page/[lang]/(docs)/_index.tsx`]: "export {};\n",
      ...(process.platform === "win32" ? {} : { [`${app}/public/say "hi".txt`]: "quotes\n" }),
    };
    await customerPush("every kind of file", files);

    expect((await subspace.status("develop")).behindPaths.sort()).toEqual(Object.keys(files).sort());
    const diff = await subspace.diff("develop");
    expect(diff.app.files.sort()).toEqual(Object.keys(files).sort());
    expect(diff.app.patch).toContain("안녕하세요");

    const result = await subspace.pull("develop");

    expect(result.applied.sort()).toEqual(Object.keys(files).sort());
    expect(result.ignored).toEqual([]);
    expect(result.conflicts).toEqual([]);
    for (const [file, content] of Object.entries(files))
      expect(Buffer.from(await Bun.file(path.join(wsRoot, file)).bytes())).toEqual(Buffer.from(content as string));
    await commit(wsRoot, "pulled");
    expect((await push()).outcome).toBe("skipped");
    await commit(wsRoot, "ours", { [service]: "ONE\ntwo\nTHREE\nfour\nfive\n" });
    expect((await push()).outcome).toBe("pushed");
    expect(await headOf(bareRoot, `develop:${app}/public`)).toBe(await headOf(wsRoot, `HEAD:${app}/public`));
  });

  test("a rename, a deletion, a changed picture, an executable and a link are refused, pulled and kept", async () => {
    const { wsRoot, bareRoot, customer, push, subspace, app, service } = await makeServed("kinds");
    await commit(wsRoot, "files", {
      [`${app}/public/logo.png`]: picture,
      [`${app}/script/run.sh`]: "echo hi\n",
      [`${app}/public/gone.txt`]: "gone\n",
    });
    expect((await push()).outcome).toBe("pushed");
    await git(customer, ["pull", "--quiet", "origin", "develop"]);
    await rename(path.join(customer, service), path.join(customer, `${app}/lib/task/moved.service.ts`));
    await change(customer, { [`${app}/public/logo.png`]: picture.slice(1), [`${app}/public/gone.txt`]: null });
    const links = process.platform !== "win32";
    if (links) await symlink("logo.png", path.join(customer, `${app}/public/link.png`));
    if (keepsModeBits()) await chmod(path.join(customer, `${app}/script/run.sh`), 0o755);
    await commit(customer, "every kind of change");
    await git(customer, ["push", "--quiet", "origin", "develop"]);

    const changed = [
      `${app}/lib/task/moved.service.ts`,
      service,
      `${app}/public/gone.txt`,
      ...(links ? [`${app}/public/link.png`] : []),
      `${app}/public/logo.png`,
      ...(keepsModeBits() ? [`${app}/script/run.sh`] : []),
    ];
    expect((await push()).undone).toEqual(changed);
    expect((await subspace.pull("develop")).applied).toEqual(changed);
    await commit(wsRoot, "pulled");

    expect(await FileSys.fileExists(path.join(wsRoot, service))).toBe(false);
    if (links) expect(await readlink(path.join(wsRoot, `${app}/public/link.png`))).toBe("logo.png");
    if (keepsModeBits()) expect((await stat(path.join(wsRoot, `${app}/script/run.sh`))).mode & 0o111).not.toBe(0);
    expect((await push()).outcome).toBe("skipped");
    expect(await headOf(bareRoot, `develop:${app}/public`)).toBe(await headOf(wsRoot, `HEAD:${app}/public`));
  });

  test("a held library picture is in the patch whole", async () => {
    const { wsRoot, customerPush, subspace, lib } = await makeServed("libpic");
    await customerPush("lib picture", { [`${lib}/public/로고.png`]: picture });

    const { libPatch } = await subspace.pull("develop");

    expect(libPatch?.files).toEqual([`${lib}/public/로고.png`]);
    await git(wsRoot, ["apply", libPatch?.path ?? "missing"]);
    expect(await Bun.file(path.join(wsRoot, `${lib}/public/로고.png`)).bytes()).toEqual(picture);
  });

  test("reads the same under git settings of the person's own", async () => {
    const { wsRoot, customerPush, subspace, service, app } = await makeServed("settings");
    for (const [key, value] of [
      ["diff.noprefix", "true"],
      ["diff.renames", "copies"],
      ["color.ui", "always"],
      ["apply.whitespace", "fix"],
      ["log.showSignature", "true"],
      ["core.quotePath", "true"],
    ] as const)
      await git(wsRoot, ["config", key, value]);
    await customerPush("trailing space", { [service]: "one  \ntwo\nthree\nfour\nfive\n", [`${app}/나.ts`]: "\n" });

    expect((await subspace.pull("develop")).applied).toEqual([service, `${app}/나.ts`]);
    expect(await FileSys.readText(path.join(wsRoot, service))).toBe("one  \ntwo\nthree\nfour\nfive\n");
  });
});

describe("a pull after a pull", () => {
  test("applies nothing again, also where the workspace moved on, and then the new commit alone", async () => {
    const { wsRoot, customerPush, subspace, service, app } = await makeServed("again");
    const store = `${app}/lib/task/task.store.ts`;
    await customerPush("first", { [service]: "one\ntwo\nTHREE\nfour\nfive\n", [store]: "a\nb\nc\nd\ne\n" });
    await subspace.pull("develop");
    await commit(wsRoot, "pulled");
    await commit(wsRoot, "reworked", { [service]: "one\ntwo\n3\nfour\nfive\n", [store]: "A\nb\nc\nd\ne\n" });

    const again = await subspace.pull("develop");
    expect(again).toMatchObject({ applied: [], conflicts: [], libPatch: null, ignored: [], present: [service, store] });
    expect(SubspaceReport.pullResult(again)).toContain("Already in this workspace (2)");
    expect((await git(wsRoot, ["status", "--porcelain"])).trim()).toBe("");

    await customerPush("second", { [store]: "a\nb\nc\nd\nE\n" });
    expect(await subspace.pull("develop")).toMatchObject({ applied: [store], conflicts: [], present: [service] });
    expect(await FileSys.readText(path.join(wsRoot, store))).toBe("A\nb\nc\nd\nE\n");
    expect(await FileSys.readText(path.join(wsRoot, service))).toBe("one\ntwo\n3\nfour\nfive\n");
  });

  test("a conflict is reported beside what arrived, and has to be settled before the next pull or push", async () => {
    const { wsRoot, customerPush, subspace, push, service, app } = await makeServed("conflict");
    const store = `${app}/lib/task/task.store.ts`;
    const tip = await customerPush("theirs", { [service]: "one\ntwo\nTHREE\nfour\nfive\n", [store]: "export {};\n" });
    await commit(wsRoot, "ours", { [service]: "one\ntwo\n3\nfour\nfive\n" });

    const result = await subspace.pull("develop");
    expect(result).toMatchObject({ applied: [service, store], conflicts: [service] });
    expect(SubspaceReport.pullResult(result)).toContain("Conflicts to settle (1)");
    expect(await FileSys.readText(path.join(wsRoot, service))).toContain("<<<<<<<");
    expect(await FileSys.fileExists(path.join(wsRoot, store))).toBe(true);

    await expect(subspace.pull("develop")).rejects.toThrow(service);
    expect((await push()).reason).toBe("workspace working tree is dirty");
    await commit(wsRoot, "kept ours", { [service]: "one\ntwo\n3\nfour\nfive\n" });
    expect((await push()).undone).toEqual([service]);
    expect((await push(tip)).outcome).toBe("pushed");
  });

  test("a file one side deleted and the other changed is left to the person, and the rest arrives", async () => {
    const { wsRoot, customerPush, subspace, push, service, app, customer } = await makeServed("deleted");
    const [ours, theirs] = [`${app}/lib/ours.ts`, `${app}/lib/theirs.ts`];
    await commit(wsRoot, "two more", { [ours]: "a\nb\nc\n", [theirs]: "a\nb\nc\n" });
    expect((await push()).outcome).toBe("pushed");
    await git(customer, ["pull", "--quiet", "origin", "develop"]);
    await customerPush("theirs", {
      [service]: "one\ntwo\nTHREE\nfour\nfive\n",
      [ours]: "a\nB\nc\n",
      [theirs]: null,
    });
    await commit(wsRoot, "ours", { [ours]: null, [theirs]: "a\nB\nc\n" });

    const result = await subspace.pull("develop");

    expect(result.applied).toEqual([service]);
    expect(result.undecided?.files).toEqual([ours, theirs]);
    expect(await FileSys.readText(path.join(wsRoot, result.undecided?.path ?? "missing"))).toContain("+B");
    expect(SubspaceReport.pullResult(result)).toContain("Deleted on one side and changed on the other (2)");
    await commit(wsRoot, "pulled");
    expect((await push()).undone).toEqual([ours, theirs]);
  });

  test("a file edited since is not touched, and the error says to commit first", async () => {
    const { wsRoot, customerPush, subspace, service } = await makeServed("edited");
    await customerPush("theirs", { [service]: "one\ntwo\nTHREE\nfour\nfive\n" });
    await change(wsRoot, { [service]: "one\ntwo\n3\nfour\nfive\n" });

    await expect(subspace.pull("develop")).rejects.toThrow(/Nothing was applied.*[Cc]ommit/s);
    expect(await FileSys.readText(path.join(wsRoot, service))).toBe("one\ntwo\n3\nfour\nfive\n");
  });
});
