import { describe, expect, test } from "bun:test";
import type { NativeSupport } from "../common/nativeSupport";
import { CheckDocsNames } from "./checkDocsNames";
import { CheckDocsNative } from "./checkDocsNative";
import { CheckDocsQuotes } from "./checkDocsQuotes";
import { CheckDocsSamples } from "./checkDocsSamples";
import { DocsSampleLayout } from "./docsSampleLayout";
import { type DocsSample, DocsSamples } from "./docsSamples";
import { ForeignNames } from "./foreignNames";
import { NativePages } from "./nativePages";

const sampleOf = (title: string, code: string, language = ""): DocsSample => ({
  file: "page.tsx",
  line: 1,
  title,
  language,
  code,
});

describe("the check of the docs' samples", () => {
  test("reports what a reader's own typecheck would, and leaves alone what a fragment only left out", () => {
    const { findings } = new CheckDocsSamples().check([
      sampleOf(
        "gone.ts",
        'import { randomCode } from "@libs/util/common";\nimport { plug } from "akanjs/service";\nimport { page } from "akanjs/pages";',
      ),
      sampleOf("broken.ts", 'export const usePaymentStatus() {\n  return { status: "ready" };\n}'),
      sampleOf(
        "twice.tsx",
        'export const Send = () => (\n  <button type="button" onClick={() => undefined} type="button">\n    Send\n  </button>\n);',
      ),
      sampleOf(
        "fragment.ts",
        'import { Err } from "../dict";\n\nasync openTicket(ticketId: string) {\n  const ticket = await this.getTicket(ticketId);\n  if (ticket.status !== "active") throw new Error("closed"); // [!code --]\n  if (ticket.status !== "active") throw new Err("ticket.error.closed"); // [!code ++]\n}',
      ),
      sampleOf("chain.ts", '.error({\n  notActive: ["The ticket is not active", "티켓이 활성 상태가 아니다."],\n})'),
      sampleOf(
        "endpoint.ts",
        'export class PostEndpoint extends endpoint(srv.post, ({ mutation }) => ({\n  publishPost: mutation(cnst.Post, { guards: [Public] })\n    .param("postId", ID)\n    .exec(async function (postId) {\n      return await this.postService.publish(postId);\n    }),\n})) {}',
      ),
    ]);
    const found = findings.map(({ where, message }) => `${where.match(/\[(.*)\]/)?.[1]} ${message.split(".")[0]}`);

    expect(found.toSorted()).toEqual([
      "broken.ts does not parse: export const usePaymentStatus() {",
      `gone.ts TS2305 Module '"@libs/util/common"' has no exported member 'randomCode'`,
      `gone.ts TS2305 Module '"akanjs/service"' has no exported member 'plug'`,
      'gone.ts no module "akanjs/pages"',
      "twice.tsx TS17001 JSX elements cannot have multiple attributes with the same name",
    ]);
  }, 120_000);

  test("holds a piece of a config to the config's type", () => {
    const piece = (setting: string) => sampleOf("apps/shop/akan.config.ts", `native: {\n  ${setting}\n},`);
    const { findings } = new CheckDocsSamples().check([
      piece('permissions: ["push"],'),
      piece('permissions: ["pushes"],'),
      piece("shortcut: [],"),
    ]);
    expect(findings.map(({ message }) => message.split(" ", 1)[0])).toEqual(["TS2820", "TS2561"]);
  }, 120_000);

  test("names what sync would refuse of the files the samples are titled with", async () => {
    const samples = [
      "apps/shop/akan.config.ts",
      "apps/shop/native/kiosk",
      "apps/shop/lib/order/order.service.ts",
      "apps/<app>/anywhere.ts",
      "apps/shop/later.ts",
      "libs/pay/lib/order/note.md",
    ].map((title) => sampleOf(title, "x"));
    const refused = await DocsSampleLayout.check(samples);
    expect(refused.map(({ sample }) => sample?.title).toSorted()).toEqual([
      "apps/shop/later.ts",
      "libs/pay/lib/order/note.md",
    ]);
    expect(refused[0]?.message).toStartWith("`akan sync` refuses ");
  });

  test("reads a page's snippets with their constants, and the files a recipe shows in one block", () => {
    const page = [
      'const title = "app.ts";',
      "const View = () => (",
      `  <Code.Snippet title={title} language="ts" code={\`const a = \${1};\`} />`,
      ");",
    ].join("\n");
    expect(DocsSamples.inPage("page.tsx", page)).toEqual([
      { file: "page.tsx", line: 3, title: "app.ts", language: "ts", code: "const a = X;" },
    ]);

    const recipe = [
      "```ts",
      "// 1. post.document.ts — the filter",
      "const a = 1;",
      "// 2. post.service.ts",
      "const b = 2;",
      "```",
    ];
    expect(DocsSamples.inMarkdown("recipe.md", recipe.join("\n")).map(({ title, line }) => `${title}:${line}`)).toEqual(
      ["post.document.ts:2", "post.service.ts:4"],
    );
  });
});

test("a quoted repository file is the one its title or first comment names, and its declared names are read", () => {
  const code =
    'export class UtilStore extends store("util" as const, () => ({ mapZoom: 8 })) {\n  async askPermission() {}\n}';
  const quoted = (title: string, body = code) => CheckDocsQuotes.quotedFileOf(sampleOf(title, body));

  expect(quoted("libs/util/lib/_util/util.store.ts")).toBe("libs/util/lib/_util/util.store.ts");
  expect(quoted("", `// libs/util/common/pad.ts\n${code}`)).toBe("libs/util/common/pad.ts");
  expect(quoted("libs/util/lib/st.ts")).toBeNull();
  expect(quoted("apps/koyo/lib/_koyo/koyo.store.ts")).toBeNull();
  expect([...CheckDocsQuotes.namesIn(code)].toSorted()).toEqual(["UtilStore", "askPermission", "mapZoom"]);
});

test("a changeset's names leave out what an API-compatible note lists, and its breaking notes name what they break", () => {
  const source = {
    file: ".changeset/a.md",
    text: [
      "---",
      '"akanjs": patch',
      "---",
      "",
      "`option.setRateLimit` takes a budget.",
      "",
      "API-compatible: `SqlDialect.empty` is",
      "optional.",
      "",
      "API-breaking: `SignCode.maxCodeFails` is `maxCodeTries`. API-compatible: `Field.Shell` is new.",
    ].join("\n"),
  };

  expect(CheckDocsNames.namesIn(source)).toEqual(["option.setRateLimit", "SignCode.maxCodeFails", "maxCodeTries"]);
  expect(CheckDocsNames.namesIn({ ...source, known: new Set(["maxCodeTries"]) })).not.toContain("maxCodeTries");
  expect(CheckDocsNames.brokenNamesIn(source)).toEqual(["SignCode.maxCodeFails"]);
});

test("a name of JavaScript, the browser, React, Bun or a database is none of the release's, and one of ours stays", () => {
  const foreign = [
    ...["Promise.allSettled", "AbortController", "queueMicrotask", "TypeError", "Partial"],
    ...["req.headers", "document.cookie", "IntersectionObserver", "RequestInit"],
    ...["useEffect", "ReactNode", "onBlur", "hrefLang", "Bun.serve"],
    ...["pg_stat_activity", "lock_timeout", "invalid_grant"],
  ];
  const ours = [
    ...["fetch.saveDraft", "Bun.saveDraft", "onLoadMore", "option.setMcp", "this.Room.latestPer", "removedHelper"],
    ...["akan_removed_metric_total", "plan_workflow", "_postSetTitle", "AKAN_AGENT", "OTEL_SERVICE_NAME"],
    ...["--pack-to", "akan check-release"],
  ];

  expect([...ForeignNames.in([...foreign, ...ours])]).toEqual(foreign);
}, 60_000);

describe("the check of the native features' pages", () => {
  const torch: NativeSupport = {
    name: "torch",
    setup: { by: "plugins", name: "torch" },
    methods: { turnOn: ["ios", "android"], prime: ["ios"] },
    events: { change: ["ios", "android"] },
  };
  const pageOf = (calls: string, ids = '{ id: "torch" }') => {
    const pages = new NativePages();
    pages.add("native/light.tsx", `const a = <NativeFeature id="torch" calls={[${calls}]} />;`);
    pages.add("native/overview.tsx", `const a = <NativeTable href="/native/light" items={[${ids}]} />;`);
    return pages;
  };
  const check = (pages: NativePages, internal: Record<string, string> = {}) =>
    CheckDocsNative.findings({ support: { torch }, pages, internal, helpersOf: () => ["useTorch"] }).map(
      (finding) => finding.split("  ")[0],
    );
  const whole = '{ key: "turnOn({ level })" }, { key: "useTorch()" }, { key: "change" }';

  test("passes a plugin whose calls and events stand on a page or in the list of internal ones", () => {
    expect(check(pageOf(whole), { "torch.prime": "useTorch calls it" })).toEqual([]);

    const task = pageOf(whole);
    task.add("cheatsheet/light.tsx", "const code = `await torch.prime();`;");
    expect(check(task)).toEqual([]);
  });

  test("names a plugin, a call and an overview row that are missing", () => {
    expect(check(new NativePages())).toEqual(["torch"]);
    expect(check(pageOf(whole))).toEqual(["torch.prime"]);
    expect(check(pageOf(whole, ""), { "torch.prime": "useTorch calls it" })).toEqual(["torch"]);
  });

  test("names what a page or a list says of a call that is not there", () => {
    const internal = { "torch.prime": "useTorch calls it" };
    expect(check(pageOf(`${whole}, { key: "turnOff()" }`), internal)).toEqual(["torch"]);
    expect(check(pageOf(whole, '{ id: "torch" }, { id: "lamp" }'), internal)).toEqual(["lamp"]);
    expect(check(pageOf(whole), { ...internal, "torch.turnOn": "shown above" })).toEqual(["torch.turnOn"]);
  });

  test("names a plugin whose committed platforms differ from its manifest", () => {
    const moved = { ...torch, events: { change: ["ios" as const] } };
    expect(CheckDocsNative.staleSupport({ torch }, { torch: { ...torch } })).toEqual([]);
    expect(CheckDocsNative.staleSupport({ torch }, { torch: moved }).map((line) => line.split("  ")[0])).toEqual([
      "torch",
    ]);
  });
});
