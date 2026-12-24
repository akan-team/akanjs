import { describe, expect, test } from "bun:test";
import { DictionaryKeys } from "./dictionaryKeys";

const read = (source: string) => DictionaryKeys.read(source, "apps/demo/lib/memo/Memo.Unit.tsx");

describe("TranslatorPasses", () => {
  test("reads the keys of a function of the file that is handed the translator as its parameter `l`", () => {
    const callees = [
      `const titleOf = (l: Translate, app: App) => l(\`app.\${app.kind}\`);`,
      "function titleOf(l, app) { return l.trans({ en: 'a', ko: 'b' }); }",
      "class Terms { static of(l: Translate) { return l('memo.title'); } }",
      "class Terms { readonly #l: Translate; constructor(l: Translate) { this.#l = l; } name() { return this.#l('memo.title'); } }",
      "const Row = memo(({ l, id }: RowProps) => <li>{l('memo.title')}</li>);",
      "const itemsOf = ({ l, line }: { l: Translate; line: Line }) => [l('memo.title')];",
    ];
    const uses = [
      "titleOf(l, app)",
      "titleOf(l as Translate, app)",
      "Terms.of(l)",
      "new Terms(l).name()",
      "<Row l={l} id={1} />",
      "itemsOf({ l, line })",
    ];
    callees.forEach((callee, index) => {
      const use = uses[index] ?? "";
      const keys = read(
        `${callee}\nexport const A = ({ app, line }) => { const { l } = usePage(); return <>{${use}}</>; };`,
      );
      expect(keys.unread, use).toEqual([]);
      expect(keys.passed, use).toEqual([]);
    });
    const unread: [string, string][] = [
      ["const titleOf = (t: Translate, app: App) => t(app.key);", "titleOf(l, app)"],
      ["const titleOf = (app: App, l: Translate) => l('memo.title');", "titleOf(l, app)"],
      ["const titleOf = (...all: Translate[]) => all[0]('memo.title');", "titleOf(l)"],
      ["const itemsOf = (held: { l: Translate }) => held;", "itemsOf({ l })"],
      ["const Row = ({ t }: { t: Translate }) => t('memo.title');", "<Row t={l} />"],
      ["const titleOf = (l: Translate) => l(data.key);", "titleOf(l)"],
      ["class Terms { #l; constructor(l) { this.#l = l; } name(data) { return this.#l(data.key); } }", "new Terms(l)"],
    ];
    for (const [callee, use] of unread) {
      const keys = read(`${callee}\nexport const A = ({ app }) => { const { l } = usePage(); return <>{${use}}</>; };`);
      expect(keys.unread.length, callee).toBeGreaterThan(0);
    }
  });

  test("names the function of another file that is handed the translator, for the route to look for", () => {
    const passed = (use: string) =>
      read(`
        import { titleOf as nameOf, Live, Row } from "@apps/demo/ui";
        import * as util from "../common/util";
        import { format } from "some-package";
        export const A = ({ app }) => { const { l } = usePage(); return <>{${use}}</>; };
      `);
    const named: [string, { to: string; at: string }][] = [
      ["nameOf(app, l)", { to: "titleOf", at: "1" }],
      ["Live.titleOf(l, app)", { to: "Live.titleOf", at: "0" }],
      ["util.titleOf(l)", { to: "titleOf", at: "0" }],
      ["nameOf({ app, l })", { to: "titleOf", at: "0.l" }],
      ["<Row l={l} />", { to: "Row", at: "0.l" }],
    ];
    for (const [use, to] of named) {
      const keys = passed(use);
      expect(keys.unread, use).toEqual([]);
      expect(keys.passed, use).toEqual([expect.objectContaining(to)]);
    }
    for (const use of ["format(l)", "app.format(l)", "nameOf(...app, l)", "<app.Row l={l} />", "nameOf([l])"])
      expect(passed(use).unread, use).toHaveLength(1);
  });

  test("gives where each exported function takes a translator, and what an exported object calls them", () => {
    const { takers } = read(`
      import { titleOf } from "./title";
      export const labelOf = (l: Translate, key: "memo.a") => l(key);
      const hintOf = (app: App, l: Translate) => l.trans({ en: "a", ko: "b" });
      const inner = (l: Translate) => l("memo.a");
      export function other(app: App) { return app; }
      export class Items { static listOf(l: Translate) { return [l("memo.a")]; } }
      export const Live = { titleOf, hint: hintOf, Row: ({ l }: RowProps) => l("memo.a") };
      export { hintOf as noteOf };
    `);
    expect(takers).toEqual({
      labelOf: { at: ["0"] },
      noteOf: { at: ["1"] },
      "Items.listOf": { at: ["0"] },
      "Live.titleOf": { same: "titleOf" },
      "Live.hint": { at: ["1"] },
      "Live.Row": { at: ["0.l"] },
      other: { at: [] },
    });
  });

  test("reads no key from `l.trans` handed on, nor from the translator in a hook's dependencies", () => {
    const keys = read(`
      export const Rows = ({ offer }) => {
        const { l } = usePage();
        const rows = useMemo(() => rowsOf(offer, l.trans), [offer, l]);
        useEffect(() => { document.title = l("memo.title"); }, [l]);
        const { trans } = { trans: l.trans };
        return <List rows={rows} trans={trans} />;
      };
    `);
    expect(keys.unread).toEqual([]);
    expect(read(`export const A = () => { const { l } = usePage(); return keep([l]); };`).unread).toHaveLength(1);
    expect(read(`export const A = () => { const { l } = usePage(); return keep(l.field); };`).unread).toHaveLength(1);
  });
});
