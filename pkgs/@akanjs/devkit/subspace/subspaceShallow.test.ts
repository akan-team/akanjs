import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { rename } from "node:fs/promises";
import path from "node:path";
import { commit, type Files, git, subspaceMirrors } from "./subspaceMirror.fixture";

setDefaultTimeout(60_000);

const { makeMirror, shallowCheckout } = subspaceMirrors();

const lines = (third: string) => `one\ntwo\n${third}\nfour\nfive\n`;
const noVerify = { verify: false };

/** A workspace that has pushed `service` twice, as `first` and as `second`, and the customer's checkout of it. */
const makePushedTwice = async (name: string) => {
  const mirror = await makeMirror(name);
  const { wsRoot, customer, subspace } = mirror;
  const service = `apps/${name}-served/lib/task/task.service.ts`;
  await commit(wsRoot, "one", { [service]: lines("first") });
  expect((await subspace.push("develop", noVerify)).outcome).toBe("pushed");
  await commit(wsRoot, "two", { [service]: lines("second") });
  expect((await subspace.push("develop", noVerify)).outcome).toBe("pushed");
  await git(customer, ["pull", "--quiet", "origin", "develop"]);
  const customerPush = async (subject: string, files: Files) => {
    await commit(customer, subject, files);
    await git(customer, ["push", "--quiet", "origin", "develop"]);
  };
  const tip = async () => (await git(mirror.bareRoot, ["rev-parse", "develop"])).trim();
  return { ...mirror, service, customerPush, tip };
};

describe("a push from a shallow checkout of the workspace", () => {
  test("goes through while the customer has committed nothing", async () => {
    const { workRoot, wsRoot, service } = await makePushedTwice("quiet");
    await commit(wsRoot, "three", { [service]: lines("third") });

    const { subspace } = await shallowCheckout(workRoot, "quiet", 1);

    expect((await subspace.push("develop", noVerify)).outcome).toBe("pushed");
  });

  test("names the missing history and blames nobody, and goes through once the history is there", async () => {
    const { workRoot, wsRoot, service, customerPush, tip } = await makePushedTwice("cut");
    await customerPush("customer notes", { "docs/theirs.md": "theirs\n" });
    await commit(wsRoot, "three", { [service]: lines("third") });
    const before = await tip();
    const { root, subspace } = await shallowCheckout(workRoot, "cut", 1);

    const result = await subspace.push("develop", noVerify);

    expect(result.outcome).toBe("refused");
    expect(result.reason).toContain("`git fetch --unshallow`");
    expect(result.reason).toContain("`fetch-depth: 0`");
    expect(result.reason).not.toContain("customer notes");
    expect(result.reason).not.toContain(service);
    expect(result.reason).not.toContain("subspace pull");
    expect(result.undone).toBeUndefined();
    expect(await tip()).toBe(before);

    await git(root, ["fetch", "--quiet", "--unshallow"]);
    expect((await subspace.push("develop", noVerify)).outcome).toBe("pushed");
  });

  test("refuses the customer's return to an earlier version, as a full checkout does", async () => {
    const { workRoot, wsRoot, subspace, service, customerPush, tip } = await makePushedTwice("earlier");
    await customerPush("back to the first", { [service]: lines("first") });
    await commit(wsRoot, "three", { [service]: lines("third") });
    const before = await tip();

    const shallow = await shallowCheckout(workRoot, "earlier", 1);
    const result = await shallow.subspace.push("develop", noVerify);

    expect(result.outcome).toBe("refused");
    expect(result.reason).toContain("`git fetch --unshallow`");
    expect((await subspace.push("develop", noVerify)).undone).toEqual([service]);
    expect(await tip()).toBe(before);
  });

  test("does not take what the oldest commit it holds has for a change made since the push", async () => {
    const { workRoot, wsRoot, subspace, service, customerPush, tip } = await makePushedTwice("merge");
    const side = `apps/merge-served/lib/task/task.store.ts`;
    await git(wsRoot, ["checkout", "--quiet", "-b", "side", "HEAD~1"]);
    await commit(wsRoot, "beside", { [side]: "export {};\n" });
    await git(wsRoot, ["checkout", "--quiet", "develop"]);
    await git(wsRoot, ["merge", "--quiet", "--no-edit", "side"]);
    await customerPush("back to the first", { [service]: lines("first") });
    const before = await tip();

    const shallow = await shallowCheckout(workRoot, "merge", 2);
    const result = await shallow.subspace.push("develop", noVerify);

    expect(result.outcome).toBe("refused");
    expect(result.reason).toContain("`git fetch --unshallow`");
    expect((await subspace.push("develop", noVerify)).undone).toEqual([service]);
    expect(await tip()).toBe(before);
  });

  test("answers as a full one does where it reaches the last push", async () => {
    const { workRoot, wsRoot, service, customerPush } = await makePushedTwice("deep");
    await customerPush("customer hotfix", { [service]: lines("theirs") });
    await commit(wsRoot, "three", { [service]: lines("third") });

    const { root, subspace } = await shallowCheckout(workRoot, "deep", 2);
    const refused = await subspace.push("develop", noVerify);

    expect(refused.undone).toEqual([service]);
    expect(refused.reason).toContain("customer hotfix");
    expect(refused.reason).not.toContain("unshallow");
    await commit(root, "taken over", { [service]: lines("theirs") });
    await commit(root, "four", { [service]: lines("fourth") });
    expect((await subspace.push("develop", noVerify)).outcome).toBe("pushed");
  });

  test("takes --overwrite, and names what of the customer's it replaced", async () => {
    const { workRoot, wsRoot, bareRoot, service, customerPush, tip } = await makePushedTwice("forced");
    await customerPush("customer hotfix", { [service]: lines("theirs"), "docs/theirs.md": "theirs\n" });
    const store = `apps/forced-served/lib/task/task.constant.ts`;
    await commit(wsRoot, "three", { [service]: lines("third"), [store]: "export const task = 3;\n" });

    const { subspace } = await shallowCheckout(workRoot, "forced", 1);
    const result = await subspace.push("develop", { ...noVerify, overwrite: await tip() });

    expect(result.outcome).toBe("pushed");
    expect(result.undone).toEqual([service]);
    expect(await git(bareRoot, ["show", "develop:docs/theirs.md"])).toBe("theirs\n");
  });
});

describe("a shallow clone of the subspace", () => {
  test("the workspace's copy of its branch is completed before a push, a status or a pull reads it", async () => {
    const { wsRoot, subspace, service, customerPush } = await makePushedTwice("ref");
    await customerPush("customer hotfix", { [service]: lines("theirs") });
    await commit(wsRoot, "three", { [service]: lines("third") });
    await git(wsRoot, ["fetch", "--quiet", "--depth=1", "subspace-acme", "develop"]);
    expect((await git(wsRoot, ["rev-list", "--count", "refs/remotes/subspace-acme/develop"])).trim()).toBe("1");

    const { anchor } = await subspace.status("develop");
    const result = await subspace.push("develop", noVerify);

    expect(anchor.incoming.map(({ subject }) => subject)).toEqual(["customer hotfix"]);
    expect(result.undone).toEqual([service]);
    expect(result.reason).toContain("customer hotfix");
    expect(result.reason).not.toContain("never received a push");
    expect((await subspace.pull("develop")).conflicts).toEqual([service]);
  });

  test("the clone a push works in needs no history", async () => {
    const { wsRoot, bareRoot, subspace, service, customerPush } = await makePushedTwice("work");
    const clone = path.join(wsRoot, ".akan/subspace/acme");
    await git(wsRoot, ["clone", "--quiet", "--no-local", "--depth=1", bareRoot, `${clone}-shallow`]);
    await rename(clone, `${clone}-full`);
    await rename(`${clone}-shallow`, clone);
    await customerPush("customer notes", { "docs/theirs.md": "theirs\n" });
    await commit(wsRoot, "three", { [service]: lines("third") });

    expect((await subspace.push("develop", noVerify)).outcome).toBe("pushed");
    expect(await git(bareRoot, ["show", `develop:${service}`])).toBe(lines("third"));
    expect((await git(bareRoot, ["rev-list", "--count", "develop"])).trim()).toBe("5");
  });
});
