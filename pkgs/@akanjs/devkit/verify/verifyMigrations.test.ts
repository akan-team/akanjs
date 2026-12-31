import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { mkdtemp, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TestFolders, writeText } from "../test/testHelpers";
import { GitRevision } from "../workspace/gitRevision";
import { ChangedSources } from "./changedSources";
import { VerifyMigrations } from "./verifyMigrations";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => TestFolders.remove(root)));
});

const model = (name: string, fields: string) => `import { via } from "akanjs/constant";

export class ${name}Input extends via((field) => ({
  ${fields}
})) {}
export class ${name}Object extends via(${name}Input, (field) => ({})) {}
export class Light${name} extends via(${name}Object, ["id"] as const, (resolve) => ({})) {}
export class ${name} extends via(${name}Object, Light${name}, (resolve) => ({})) {}
`;
const task = "apps/shop/lib/task/task.constant.ts";
const member = "libs/shared/lib/member/member.constant.ts";
const shop = { name: "shop", libs: ["shared"] };
const cafe = { name: "cafe", libs: ["shared"] };

const repo = async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "akan-migrations-"));
  roots.push(root);
  const git = (...args: string[]) => {
    const identity = ["-c", "user.email=dev@example.com", "-c", "user.name=dev", "-c", "commit.gpgsign=false"];
    const { exitCode, stdout } = Bun.spawnSync(["git", ...identity, ...args], { cwd: root });
    expect(exitCode).toBe(0);
    return stdout.toString().trim();
  };
  const write = async (file: string, text: string) => await writeText(path.join(root, file), text);
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "--no-verify", "-m", message);
  };
  git("init", "-q", "-b", "main");
  await write(task, model("Task", "title: field(String), count: field(Int),"));
  await write(member, model("Member", "nick: field(String),"));
  await write("apps/shop/script/migration/202601010000_older.ts", "export default 1;\n");
  commit("release");
  git("switch", "-q", "-c", "work");
  return { root, git, write, commit };
};
const lines = async (root: string, apps = [shop, cafe]) => {
  const sources = await ChangedSources.since(root);
  return (sources ? await VerifyMigrations.found(sources, apps) : []).map(
    ({ file, line, severity, message, fix }) => `${file}:${line} ${severity} ${message} | ${fix}`,
  );
};

describe("VerifyMigrations", () => {
  test("names what a branch did to stored fields, committed or not, with the command for it", async () => {
    const { root, write, commit } = await repo();
    await write(task, model("Task", "heading: field(String), count: field(Int),"));
    commit("rename");
    await write(task, model("Task", "heading: field(String), count: field(String), org: field(ID), by: field(ID),"));

    expect(await lines(root)).toEqual([
      `${task}:4 warning Task.count was Int and is String: stored rows hold the old type | akan create-migration convertTaskCount shop`,
      `${task}:4 warning Task.title is gone and heading is new: stored rows keep the old name | if renamed, akan create-migration renameTaskTitle shop`,
      `${task}:4 warning Task.org, by are new and required: stored rows have none | a default, .optional() or akan create-migration fillTask shop`,
    ]);
  });

  test("names the enum values a field lost, which a stored row may still hold", async () => {
    const { root, git, write, commit } = await repo();
    const memo = "apps/shop/lib/memo/memo.constant.ts";
    const taking = (values: string) =>
      `${model("Memo", "state: field(State),")}export class State extends enumOf("state", [${values}] as const) {}\n`;
    git("switch", "-q", "main");
    await write(memo, taking('"open", "held", "done"'));
    commit("a model with an enum");
    git("switch", "-q", "-c", "fewer");
    await write(memo, taking('"open", "done"'));

    expect(await lines(root)).toEqual([
      `${memo}:4 warning Memo.state no longer takes held: a stored row that holds it cannot be saved again | akan create-migration convertMemoState shop`,
    ]);
  });

  test("is silent once the same change adds a migration to the app, and an older one is none", async () => {
    const { root, write, commit } = await repo();
    await write(task, model("Task", "heading: field(String), count: field(Int),"));
    await write("apps/shop/script/migration/202601010000_older.ts", "export default 2;\n");
    expect(await lines(root)).toHaveLength(1);

    await write("apps/shop/script/migration/202602010000_renameTaskTitle.ts", "export default 1;\n");
    expect(await lines(root)).toEqual([]);
    commit("with its migration");
    expect(await lines(root)).toEqual([]);
  });

  test("names a library's field once, for every app that uses it and carries no migration", async () => {
    const { root, write } = await repo();
    await write(member, model("Member", "alias: field(String),"));
    expect(await lines(root, [shop, cafe, { name: "tool", libs: [] }])).toEqual([
      `${member}:4 warning Member.nick is gone and alias is new: stored rows keep the old name | if renamed, akan create-migration renameMemberNick shop (and cafe)`,
    ]);

    await write("apps/shop/script/migration/202602010000_renameMemberNick.ts", "export default 1;\n");
    expect(await lines(root)).toEqual([expect.stringContaining("akan create-migration renameMemberNick cafe")]);
    expect(await lines(root, [shop])).toEqual([]);
  });

  test("reads no model while no constant file changed, and none of an app whose own did not", async () => {
    const { root, write } = await repo();
    const read = spyOn(GitRevision.prototype, "filesAt");
    try {
      await write("apps/shop/lib/task/task.service.ts", "export const a = 1;\n");
      expect(await lines(root)).toEqual([]);
      await write(task, model("Task", "heading: field(String), count: field(Int),"));
      expect(await lines(root, [cafe])).toEqual([]);
      expect(await lines(root, [])).toEqual([]);
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
    }
  });

  test("takes a model that is new on the branch, or removed by it, for no change of stored rows", async () => {
    const { root, write, commit } = await repo();
    await write("apps/shop/lib/bill/bill.constant.ts", model("Bill", "sum: field(Int),"));
    commit("a new model");
    await write("apps/shop/lib/bill/bill.constant.ts", model("Bill", "total: field(Int),"));
    await unlink(path.join(root, task));
    expect(await lines(root)).toEqual([]);
  });

  test("has nothing to say on the default branch after a commit, nor where the history is missing", async () => {
    const { root, git, write, commit } = await repo();
    git("switch", "-q", "main");
    await write(task, model("Task", "heading: field(String), count: field(Int),"));
    expect(await lines(root)).toHaveLength(1);
    commit("on main");
    expect(await lines(root)).toEqual([]);

    const clone = await mkdtemp(path.join(os.tmpdir(), "akan-migrations-"));
    roots.push(clone);
    git("switch", "-q", "work");
    git("clone", "-q", "--depth", "1", "--branch", "work", `file://${root}`, path.join(clone, "shallow"));
    //? Git from 2.49 leaves it out of a clone of one named branch.
    git("-C", path.join(clone, "shallow"), "remote", "set-head", "origin", "work");
    await writeText(path.join(clone, "shallow", task), model("Task", "heading: field(String), count: field(Int),"));
    expect(await lines(path.join(clone, "shallow"))).toHaveLength(1);
    //? What a CI checkout holds: its one commit, and no branch to compare it with.
    git("-C", path.join(clone, "shallow"), "remote", "set-head", "origin", "--delete");
    expect(await lines(path.join(clone, "shallow"))).toEqual([]);
    expect(await lines(clone)).toEqual([]);
  });
});
