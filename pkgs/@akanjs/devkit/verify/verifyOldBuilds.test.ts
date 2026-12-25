import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp, unlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { TestFolders, writeText } from "../test/testHelpers";
import { ChangedSources, type VerifiedApp } from "./changedSources";
import { VerifyOldBuilds } from "./verifyOldBuilds";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => TestFolders.remove(root)));
});

const signal = (model: string, endpoints: string) => `import { endpoint } from "akanjs/signal";

export class ${model}Endpoint extends endpoint(srv.${model}, ({ mutation }) => ({
  ${endpoints}
})) {}
`;
const act = (name: string, chain = "") => `${name}: mutation(cnst.Bill)${chain}.exec(async function () {}),`;
const invoice = "apps/shop/lib/invoice/invoice.signal.ts";
const member = "libs/shared/lib/member/member.signal.ts";
const shop = { name: "shop", libs: ["shared"] };
const cafe = { name: "cafe", libs: ["shared"] };

const repo = async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "akan-old-builds-"));
  roots.push(root);
  const git = (...args: string[]) => {
    const identity = ["-c", "user.email=dev@example.com", "-c", "user.name=dev", "-c", "commit.gpgsign=false"];
    expect(Bun.spawnSync(["git", ...identity, ...args], { cwd: root }).exitCode).toBe(0);
  };
  const write = async (file: string, text: string) => await writeText(path.join(root, file), text);
  const commit = (message: string) => {
    git("add", "-A");
    git("commit", "-q", "--no-verify", "-m", message);
  };
  git("init", "-q", "-b", "main");
  await write(invoice, signal("invoice", `${act("holdInvoice")} ${act("payInvoice")}`));
  await write(member, signal("member", act("blockMember")));
  await write("apps/shop/lib/bill/bill.constant.ts", "export class Bill extends via((field) => ({})) {}\n");
  commit("release");
  git("switch", "-q", "-c", "work");
  return { root, write, commit };
};
const lines = async (root: string, apps: VerifiedApp[] = [shop, cafe]) => {
  const sources = await ChangedSources.since(root);
  return sources
    ? (await VerifyOldBuilds.found(sources, apps)).map(
        ({ file, line, severity, message, fix }) => `${file}:${line} ${severity} ${message} | ${fix}`,
      )
    : null;
};
const beside = "keep it beside the new one, marked `@deprecated`, until the request log shows no call of it";
const anew = "keep it as it was and give the new shape an endpoint of its own";
const stay = "keep the old address with the options `name`, `path`, `prefix`, `globalPrefix` or `method`";

describe("VerifyOldBuilds", () => {
  test("names the endpoints a branch took from installed builds, committed or not", async () => {
    const { root, write, commit } = await repo();
    await write(invoice, signal("invoice", `${act("pauseInvoice")} ${act("payInvoice")}`));
    commit("rename");
    await write(invoice, signal("invoice", `${act("pauseInvoice")} ${act("payInvoice", '.body("memo", String)')}`));

    expect(await lines(root)).toEqual([
      `${invoice}:4 warning installed builds of shop may still call fetch.holdInvoice, which is gone | ${beside}`,
      `${invoice}:4 warning installed builds of shop may still call fetch.payInvoice, which newly requires "memo" | ${anew}`,
    ]);
  });

  test("says once what a file lost, and a library's endpoint once for every app that uses it", async () => {
    const { root, write } = await repo();
    await unlink(path.join(root, invoice));
    await write(member, signal("member", act("banMember")));

    expect(await lines(root, [shop, cafe, { name: "tool", libs: [] }])).toEqual([
      `${invoice}:0 warning installed builds of shop may still call fetch.holdInvoice, fetch.payInvoice, which are gone | ${beside}`,
      `${member}:4 warning installed builds of shop, cafe may still call fetch.blockMember, which is gone | ${beside}`,
    ]);
    expect(await lines(root, [])).toEqual([]);
  });

  test("a move to another model's module is told with both addresses, and a class of another name is not", async () => {
    const { root, write } = await repo();
    const [bill, note] = ["apps/shop/lib/bill/bill.signal.ts", "apps/shop/lib/bill/bill.constant.ts"];
    await write(invoice, signal("invoice", act("payInvoice")));
    await write(bill, signal("bill", act("holdInvoice")));
    expect(await lines(root)).toEqual([
      `${bill}:4 warning installed builds of shop may still call fetch.holdInvoice, which was at POST /invoice/holdInvoice and is at POST /bill/holdInvoice | ${stay}`,
    ]);

    await write(bill, signal("bill", ""));
    const both = signal("invoice", `${act("holdInvoice")} ${act("payInvoice")}`);
    await write(invoice, both.replaceAll("cnst.Bill", "cnst.Note"));
    expect(await lines(root)).toHaveLength(2);
    await write(note, "export class Note extends via((field) => ({})) {}\n");
    expect(await lines(root)).toEqual([]);
  });

  test("an app's own module that covers a library's is told at the module, with the spread it lacks", async () => {
    const { root, write } = await repo();
    const own = "apps/shop/lib/member/member.signal.ts";
    await write(own, signal("member", act("greetMember")));
    expect(await lines(root)).toEqual([
      `${own}:3 warning installed builds of shop may still call fetch.blockMember, which the member module of apps/shop does not take over from libs/shared | spread the library's own into its classes: \`...member.endpoints\`, \`...member.slices\``,
    ]);
    await write(own, signal("member", act("greetMember")).replace("})) {}", "}), ...member.endpoints) {}"));
    expect(await lines(root)).toEqual([]);
  });

  test("another API or socket prefix is told once for the app, since each build took the old one along", async () => {
    const { root, write, commit } = await repo();
    const file = "apps/shop/akan.config.ts";
    const config = (api: string) => `export default {\n  native: {},\n  api: { ${api} },\n};\n`;
    await write(file, config('prefix: "/backend"'));
    expect(await lines(root)).toEqual([]);
    commit("a config of its own");
    Bun.spawnSync(["git", "branch", "-f", "main", "HEAD"], { cwd: root });

    await write(file, config('prefix: "/v2"'));
    expect(await lines(root)).toEqual([
      `${file}:3 warning installed builds of shop call the server under /backend, which is /v2 now | keep \`api.prefix\` as it was: each build took it along`,
    ]);
    await write(file, config('prefix: "/backend", websocketPrefix: "/socket"'));
    expect(await lines(root)).toEqual([
      `${file}:3 warning installed builds of shop open their socket at /backend/ws, which is /backend/socket now | keep \`api.websocketPrefix\` as it was: each build took it along`,
    ]);
    expect(await lines(root, [cafe])).toEqual([]);
  });

  test("has nothing to say of an endpoint the branch itself added, nor without a history to compare with", async () => {
    const { root, write, commit } = await repo();
    const both = `${act("holdInvoice")} ${act("payInvoice")}`;
    await write(invoice, signal("invoice", `${both} ${act("pauseInvoice")}`));
    commit("a new endpoint");
    await write(invoice, signal("invoice", `${both} ${act("stopInvoice")}`));
    expect(await lines(root)).toEqual([]);

    const bare = await mkdtemp(path.join(os.tmpdir(), "akan-old-builds-"));
    roots.push(bare);
    await writeText(path.join(bare, invoice), signal("invoice", act("holdInvoice")));
    expect(await lines(bare)).toBeNull();
  });
});
