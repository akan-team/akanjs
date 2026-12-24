import { describe, expect, test } from "bun:test";
import { DictionaryKeys } from "./dictionaryKeys";

const read = (source: string) => DictionaryKeys.read(source, "apps/demo/lib/memo/Memo.Unit.tsx");

describe("DictionaryKeyNarrowing", () => {
  test("follows a key read from data where the code compared it with what the file writes", () => {
    const shown = (body: string) =>
      read(`
        const keys = ["order.gone", "refund.late"] as const;
        const keySet = new Set(["order.gone", "refund.late"]);
        const table = { "order.gone": 1, "refund.late": 2 };
        export const Note = ({ notice, data }: { notice: { key: string }; data: string }) => {
          const { l } = usePage();
          const key = notice.key;
          ${body}
        };
      `);
    const proven = [
      `return key.startsWith("order.") ? l._(key) : null;`,
      `return !key.startsWith("order.") ? null : l._(key);`,
      `return (keys as readonly string[]).includes(notice.key) && l._(notice.key);`,
      `return keySet.has(key) ? l._(key) : null;`,
      `return key in table ? l._(key) : null;`,
      `return Object.hasOwn(table, key) ? l._(key) : null;`,
      `return key === "order.gone" || key === "refund.late" ? l(key) : null;`,
      `return data && key.startsWith("order.") ? l._(key) : null;`,
      `if (!key.startsWith("order.")) return null; return <p onClick={() => say(l._(key))}>{l._(key)}</p>;`,
      `if (key.startsWith("order.")) { const text = l._(key); return text; } return null;`,
      `const isOrder = key.startsWith("order."); return isOrder ? l._(key) : null;`,
      `return /^order\\.\\w+$/.test(key) ? l._(key) : null;`,
    ];
    for (const body of proven) {
      const keysRead = shown(body);
      expect(keysRead.unread, body).toEqual([]);
      expect(keysRead.names, body).toContain("order");
    }
    const unproven = [
      `return key.startsWith("order") ? l._(key) : null;`,
      `return key.startsWith("order.") ? null : l._(key);`,
      `return key.startsWith("order.") || data ? l._(key) : null;`,
      `return data.startsWith("order.") ? l._(key) : null;`,
      `return key.includes("order.") ? l._(key) : null;`,
      `return key !== "order.gone" ? l._(key) : null;`,
      `return key === data ? l._(key) : null;`,
      `if (!key.startsWith("order.")) say(data); return l._(key);`,
      `return isShown(key) ? l._(key) : null;`,
      `return /^order\\.|\\w+$/.test(key) ? l._(key) : null;`,
      `return /order\\.\\w+$/.test(key) ? l._(key) : null;`,
      `let late = key; if (!late.startsWith("order.")) return null; late = data; return l._(late);`,
    ];
    for (const body of unproven) expect(shown(body).unread, body).toHaveLength(1);
  });

  test("follows a variable or a state typed with the keys it can hold", () => {
    const note = (declared: string) =>
      read(`
        type NoteKey = "order.gone" | \`refund.\${string}\` | null;
        export const Note = () => { const { l } = usePage(); ${declared}; return noteKey ? l(noteKey) : null; };
      `);
    for (const declared of [
      `const [noteKey, setNoteKey] = useState<NoteKey>(null)`,
      `const [noteKey, setNoteKey] = React.useState<"order.gone" | undefined>()`,
      `let noteKey: NoteKey = null; noteKey = pick()`,
      `const noteKey: NoteKey = pick()`,
    ])
      expect(note(declared).unread, declared).toEqual([]);
    for (const declared of [
      `const [noteKey, setNoteKey] = useState<string | null>(null)`,
      `const [setNoteKey, noteKey] = useState<NoteKey>(null)`,
      `const [noteKey] = useStore<NoteKey>()`,
      `const noteKey = pick() as NoteKey`,
    ])
      expect(note(declared).unread, declared).toHaveLength(1);
  });

  test("reads an error of any module as one, by its type or by the condition around it", () => {
    const shown = (type: string, body: string) =>
      read(`export const Refusal = ({ error }: { error: ${type} }) => { const { l } = usePage(); return ${body}; };`);
    const any: [string, string][] = [
      [`\`\${string}.error.\${string}\``, "<p>{l._(error)}</p>"],
      [`\`\${string}.error.\${string}\` | null`, "error ? <p>{l._(error)}</p> : null"],
      ["string", `error.includes(".error.") ? l._(error) : l.trans({ en: "Failed", ko: "실패" })`],
      ["string", `/^\\w+\\.error\\.\\w+$/.test(error) ? l._(error) : null`],
    ];
    for (const [type, body] of any) {
      const keys = shown(type, body);
      expect(keys.unread, body).toEqual([]);
      expect(keys.anyKinds, body).toEqual(["error"]);
    }
    expect(shown("string", "l._(error)").unread).toHaveLength(1);
    expect(shown(`\`\${string}.\${string}\``, "l._(error)").unread).toHaveLength(1);
  });
});
