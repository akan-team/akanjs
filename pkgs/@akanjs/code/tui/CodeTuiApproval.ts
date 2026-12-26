import type { CodeAgentApprovalRequest, CodeAgentCallPart } from "../wire";
import { CodeTuiLines, type CodeTuiRow } from "./CodeTuiLines";

const count = (value: number) => value.toLocaleString("en-US");
const plural = (value: number, noun: string) => `${count(value)} ${noun}${value === 1 ? "" : "s"}`;

// What a call would do, as the person is asked about it. Its text always stands behind a gutter or its label, so no
// line of it can pass for one of these.
export class CodeTuiApproval {
  static readonly startRows = 12;
  /** Longest label that shares a row with its text. */
  static readonly #inlineLabel = 20;
  static readonly #gutter = { text: "  │ ", dim: true };
  static readonly #empty = { text: "(empty)", dim: true, italic: true };
  static readonly #tab = "    ";

  static title(request: CodeAgentApprovalRequest) {
    return request.summary.replace(/\s+/g, (space) => (space.includes("\n") ? " ⏎ " : space));
  }

  /** The whole input; empty when the title says it all, or the engine is older than the field. */
  static rows(request: CodeAgentApprovalRequest): CodeTuiRow[] {
    const parts = request.input ?? [];
    const [only] = parts;
    if (!only || (parts.length === 1 && !only.omitted && !only.written && CodeTuiApproval.#inTitle(request, only.text)))
      return [];
    return [
      ...parts.flatMap(CodeTuiApproval.#notes),
      ...parts.flatMap((part) => [
        ...CodeTuiApproval.#part(part),
        ...(part.omitted ? [CodeTuiApproval.#note(`… ${plural(part.omitted, "more character")} left out`)] : []),
      ]),
    ];
  }

  /** Its first rows, and how many lines are left to read. */
  static start(request: CodeAgentApprovalRequest, width: number): CodeTuiRow[] {
    const rows = CodeTuiApproval.rows(request);
    const shown: CodeTuiRow[] = [];
    let whole = 0;
    let cut = false;
    for (const row of rows) {
      const room = CodeTuiApproval.startRows - shown.length;
      // Cut before it is wrapped: a line may hold the whole of a file, and this runs for every frame.
      const most = width * (room + 1);
      const spans = row.spans.map((span) => ({ ...span, text: span.text.slice(0, most) }));
      const lines = CodeTuiLines.rows([{ ...row, spans }], width, "");
      shown.push(...lines.slice(0, room).map((line) => ({ spans: line.spans })));
      cut = room > 0 && (lines.length > room || row.spans.some(({ text }) => text.length > most));
      if (cut || !room) break;
      whole += 1;
    }
    const left = rows.length - whole - (cut ? 1 : 0);
    if (!cut && !left) return shown;
    const rest = [cut ? "the rest of this line" : "", left ? plural(left, "more line") : ""]
      .filter(Boolean)
      .join(" and ");
    return [...shown, CodeTuiApproval.#note(`… ${rest} · v reads all of it`)];
  }

  static #inTitle(request: CodeAgentApprovalRequest, text: string) {
    return !text.includes("\n") && request.summary.endsWith(` ${text}`);
  }

  static #notes({ label, omitted, written }: CodeAgentCallPart): CodeTuiRow[] {
    const notes = [
      omitted ? `${label}: its last ${plural(omitted, "character")} are too much for this card and are not in it` : "",
      written ? `${label}: ${plural(written, "invisible character")} written out, like ⟨U+202E⟩` : "",
    ];
    return notes.flatMap((note) => (note ? [CodeTuiApproval.#note(`! ${note}`)] : []));
  }

  static #note(text: string): CodeTuiRow {
    return { prefix: { text: "  " }, spans: [{ text, color: "yellow" }] };
  }

  static #part({ label, text }: CodeAgentCallPart): CodeTuiRow[] {
    const lines = text.replaceAll("\t", CodeTuiApproval.#tab).split("\n");
    if (lines.length === 1 && label.length <= CodeTuiApproval.#inlineLabel)
      return [
        {
          prefix: { text: `  ${label}  `, dim: true },
          spans: [text ? { text: lines[0] ?? "" } : CodeTuiApproval.#empty],
        },
      ];
    return [
      { spans: [{ text: `  ${label}`, dim: true }] },
      ...lines.map((line) => ({
        prefix: CodeTuiApproval.#gutter,
        hang: CodeTuiApproval.#gutter.text,
        spans: [text ? { text: line } : CodeTuiApproval.#empty],
      })),
    ];
  }
}
