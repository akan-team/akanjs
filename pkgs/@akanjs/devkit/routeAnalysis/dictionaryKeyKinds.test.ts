import { describe, expect, test } from "bun:test";
import { DictionaryKeys } from "./dictionaryKeys";

const read = (shown: string, declared = "") =>
  DictionaryKeys.read(
    `import { msg, usePage } from "@apps/demo/client";
${declared}
export const View = ({ error, field, kind }: { error: string; field: string; kind: string }) => {
  const { l } = usePage();
  ${shown}
};`,
    "apps/demo/lib/memo/Memo.Unit.tsx",
  );
const kindsOf = ({ names, anyKinds }: ReturnType<typeof read>) => ({
  names: names.filter((name) => name.includes("#")),
  anyKinds,
});

describe("DictionaryKeyKinds", () => {
  test("a key written whole, started or finished names the errors or descriptions of its module", () => {
    const shown: [string, string[]][] = [
      [`return l("memo.title.desc");`, ["memo#desc"]],
      [`return l(\`memo.\${field}.desc\`);`, ["memo#desc"]],
      [`return l(\`noticeLevel.\${kind}.desc\`);`, ["noticeLevel#desc"]],
      [`return l("memo.error.notFound");`, ["memo#error"]],
      [`return l(\`memo.error.\${kind}\`);`, ["memo#error"]],
      [`return error.startsWith("memo.error.") ? l._(error) : null;`, ["memo#error"]],
      [`return <Note label="memo.title.desc" />;`, ["memo#desc"]],
    ];
    for (const [source, names] of shown) expect(kindsOf(read(source)), source).toEqual({ names, anyKinds: [] });
  });

  test("a key whose module is computed can name any module's", () => {
    expect(kindsOf(read(`return l(\`\${kind}.title.desc\`);`))).toEqual({ names: [], anyKinds: ["desc"] });
    expect(kindsOf(read(`return l(\`\${kind}.error.\${field}\`);`))).toEqual({ names: [], anyKinds: ["error"] });
    expect(kindsOf(read(`return l(kind + ".desc");`))).toEqual({ names: [], anyKinds: ["desc"] });
  });

  test("the end of a key written apart from its start counts for the module it is put behind", () => {
    const tails = `const parts = ["title", "title.desc"] as const;`;
    expect(kindsOf(read(`return parts.map((part) => l(\`memo.\${part}\`));`, tails)).names).toContain("memo#desc");
    const ends = `const ends = ["error.notFound"] as const;`;
    expect(kindsOf(read(`return ends.map((end) => l(\`memo.\${end}\`));`, ends)).names).toContain("memo#error");
    const open = `interface Props { label: \`memo.\${string}\` }
const Row = ({ label }: Props) => { const { l } = usePage(); return l(label); };`;
    expect(kindsOf(read("return null;", open)).names).toEqual(["memo#desc", "memo#error"]);
  });

  test("a plain label, a toast, a thrown error and a compared key load neither", () => {
    const shown = [
      `return l(\`memo.\${field}\`);`,
      `return l("memo.desc");`,
      `return l("memo.signal.getMemo.desc");`,
      `return rows.sort({ createdAt: "desc" });`,
      `msg.error("memo.error.notFound"); return null;`,
      `msg.error(kind ? "memo.error.notFound" : "memo.error.tooLong"); return null;`,
      `throw new Err("memo.error.notFound");`,
      `return error === "memo.error.notFound" ? l("memo.gone") : null;`,
      `return l({ "memo.error.notFound": "memo.gone" }[error] ?? "memo.failed");`,
    ];
    for (const source of shown) expect(kindsOf(read(source)), source).toEqual({ names: [], anyKinds: [] });
  });

  test("a server module hands on the keys it passes, not those it translates", () => {
    const handed = read(`return <Note label="memo.title.desc" title={l("user.name.desc")} />;`);
    expect(handed.propNames).toEqual(["memo#desc"]);
  });
});
