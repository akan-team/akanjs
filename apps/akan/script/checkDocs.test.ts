import { describe, expect, test } from "bun:test";
import { CheckDocsNames } from "./checkDocsNames";
import { CheckDocsQuotes } from "./checkDocsQuotes";
import { CheckDocsSamples } from "./checkDocsSamples";
import { DocsSampleLayout } from "./docsSampleLayout";
import { type DocsSample, DocsSamples } from "./docsSamples";
import { ForeignNames } from "./foreignNames";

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
