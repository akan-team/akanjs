import type { CodeAgent } from "../agent/CodeAgent";
import type { CodeSessionEntry } from "../agent/CodeSessionIndex";
import type { CodeTranscript } from "../wire";
import { CodeTuiApproval } from "./CodeTuiApproval";
import { CodeTuiDiff } from "./CodeTuiDiff";
import { type CodeTuiLine, CodeTuiLines, type CodeTuiRow, type CodeTuiSpan } from "./CodeTuiLines";
import { CodeTuiMarkdown } from "./CodeTuiMarkdown";

interface OverlayText {
  title: string;
  text: string;
  diff?: boolean;
  /** Drawn as they are, in place of `text`: read as Markdown, a text could lose some of what it says. */
  rows?: CodeTuiRow[];
}

export interface CodeTuiPickerItem {
  key: string;
  label: string;
  detail?: string;
}

export interface CodeTuiPickerState {
  title: string;
  items: CodeTuiPickerItem[];
  at: number;
  onPick: (key: string) => void;
}

interface CodeTuiOverlayHost {
  render: () => void;
  say: (text: string) => void;
}

export class CodeTuiOverlay {
  readonly #agent: CodeAgent;
  readonly #transcript: CodeTranscript;
  readonly #host: CodeTuiOverlayHost;
  #overlay: OverlayText | null = null;
  #overlayAt = 0;
  #lines: { rows: CodeTuiRow[]; width: number; lines: CodeTuiLine[] } | null = null;
  #picker: { entries: CodeSessionEntry[]; at: number } | null = null;
  #genericPicker: CodeTuiPickerState | null = null;

  constructor(agent: CodeAgent, transcript: CodeTranscript, host: CodeTuiOverlayHost) {
    this.#agent = agent;
    this.#transcript = transcript;
    this.#host = host;
  }

  get shown() {
    return this.#overlay !== null || this.#genericPicker !== null;
  }

  get picker() {
    return this.#picker;
  }

  block(width: number, height: number) {
    if (this.#genericPicker) return this.#genericPickerBlock(width, height);
    if (this.#picker) return this.#pickerBlock(width, height);
    const overlay = this.#overlay;
    if (!overlay) return null;
    const room = Math.max(1, height - 3);
    const body = Math.max(8, width - 4);
    const all = overlay.rows
      ? this.#wrapped(overlay.rows, body)
      : overlay.diff
        ? CodeTuiLines.rows(CodeTuiDiff.diffRows(overlay.text), body, "diff")
        : CodeTuiOverlay.#overlayRows(overlay.text, body);
    const first = Math.max(0, Math.min(this.#overlayAt, all.length - room));
    return {
      title: overlay.title,
      lines: all.slice(first, first + room),
      above: first,
      below: Math.max(0, all.length - first - room),
      selectable: false,
    };
  }

  // Kept between frames: a call can hold a whole file, and every key that scrolls it draws one.
  #wrapped(rows: CodeTuiRow[], width: number) {
    if (this.#lines?.rows !== rows || this.#lines.width !== width)
      this.#lines = { rows, width, lines: CodeTuiLines.rows(rows, width, "rows") };
    return this.#lines.lines;
  }

  #genericPickerBlock(width: number, height: number) {
    const picker = this.#genericPicker;
    if (!picker) return null;
    const room = Math.max(1, height - 3);
    const body = Math.max(8, width - 4);
    const first = Math.max(0, Math.min(picker.at - Math.floor(room / 2), picker.items.length - room));
    const rows = picker.items.slice(first, first + room).map((item, at): CodeTuiRow => {
      const selected = first + at === picker.at;
      return {
        prefix: { text: selected ? "❯ " : "  ", color: "cyan" },
        spans: [
          { text: item.label, bold: selected },
          ...(item.detail ? ([{ text: `  ${item.detail}`, dim: true }] satisfies CodeTuiSpan[]) : []),
        ],
      };
    });
    return {
      title: picker.title,
      lines: rows.flatMap((row, at) => CodeTuiLines.rows([row], body, `pick:${first + at}`).slice(0, 1)),
      above: first,
      below: Math.max(0, picker.items.length - first - room),
      selectable: true,
    };
  }

  #pickerBlock(width: number, height: number) {
    const picker = this.#picker;
    if (!picker) return null;
    const room = Math.max(1, height - 3);
    const body = Math.max(8, width - 4);
    const first = Math.max(0, Math.min(picker.at - Math.floor(room / 2), picker.entries.length - room));
    const rows = picker.entries
      .slice(first, first + room)
      .map((entry, at) => CodeTuiOverlay.#sessionRow(entry, first + at === picker.at));
    return {
      title: `sessions · ${picker.entries.length}`,
      lines: rows.flatMap((row, at) => CodeTuiLines.rows([row], body, `sessions:${first + at}`).slice(0, 1)),
      above: first,
      below: Math.max(0, picker.entries.length - first - room),
      selectable: true,
    };
  }

  static #sessionRow(entry: CodeSessionEntry, selected: boolean): CodeTuiRow {
    const label = entry.name ?? entry.id.slice(0, 8);
    return {
      prefix: { text: selected ? "❯ " : "  ", color: "cyan" },
      spans: [
        { text: label, bold: selected },
        {
          text: `  ${CodeTuiOverlay.#ago(entry.updatedAt)} · ${entry.turns} turn${entry.turns === 1 ? "" : "s"}`,
          dim: true,
        },
        ...(entry.opening ? ([{ text: `  ${entry.opening}`, dim: true }] satisfies CodeTuiSpan[]) : []),
      ],
    };
  }

  static #ago(at: number) {
    const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
    if (minutes < 60) return `${minutes}m ago`;
    if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
    return `${Math.round(minutes / (60 * 24))}d ago`;
  }

  static #overlayRows(text: string, width: number): CodeTuiLine[] {
    return text
      .split("\n")
      .flatMap((line, at) =>
        CodeTuiLines.rows(
          line.trim() ? CodeTuiMarkdown.rows(line, width) : [{ spans: [{ text: " " }] }],
          width,
          `overlay:${at}`,
        ),
      );
  }

  openSessions = (filter?: string) => {
    const needle = filter?.trim().toLowerCase() ?? "";
    const all = this.#agent.sessions();
    const entries = needle
      ? all.filter(
          (entry) =>
            entry.id.toLowerCase().includes(needle) ||
            (entry.name ?? "").toLowerCase().includes(needle) ||
            entry.opening.toLowerCase().includes(needle),
        )
      : all;
    if (!entries.length) return this.#host.say(needle ? `no sessions matching "${filter}"` : "no stored sessions yet");
    const current = this.#transcript.info?.sessionId;
    this.#overlay = null;
    this.#genericPicker = null;
    this.#picker = {
      entries,
      at: Math.max(
        0,
        entries.findIndex((entry) => entry.id === current),
      ),
    };
    this.#host.render();
  };

  openPicker(title: string, items: CodeTuiPickerItem[], onPick: (key: string) => void, initialKey?: string) {
    if (!items.length) return this.#host.say(`nothing to choose in ${title}`);
    this.#overlay = null;
    this.#picker = null;
    this.#genericPicker = {
      title,
      items,
      at: Math.max(0, initialKey ? items.findIndex((item) => item.key === initialKey) : 0),
      onPick,
    };
    this.#host.render();
  }

  pickCurrent() {
    const picker = this.#genericPicker;
    if (!picker) return false;
    const item = picker.items[picker.at];
    this.dismiss();
    if (item) picker.onPick(item.key);
    return true;
  }

  move(delta: number) {
    if (this.#genericPicker) {
      this.#genericPicker.at = Math.max(
        0,
        Math.min(this.#genericPicker.items.length - 1, this.#genericPicker.at + delta),
      );
      this.#host.render();
      return;
    }
    const picker = this.#picker;
    if (!picker) return;
    picker.at = Math.max(0, Math.min(picker.entries.length - 1, picker.at + delta));
    this.#host.render();
  }

  scroll(delta: number) {
    if (this.#genericPicker) return this.move(Math.sign(delta));
    this.#overlayAt = Math.max(0, this.#overlayAt + Math.trunc(delta));
    this.#host.render();
  }

  open(title: string, text: string) {
    this.#picker = null;
    this.#genericPicker = null;
    this.#overlay = { title, text };
    this.#overlayAt = 0;
    this.#host.render();
  }

  openDiff(title: string, diffText: string) {
    this.#picker = null;
    this.#genericPicker = null;
    this.#overlay = { title, text: diffText, diff: true };
    this.#overlayAt = 0;
    this.#host.render();
  }

  /** The whole of the call that waits for an approval. */
  openCall = () => {
    const approval = this.#transcript.approval;
    const rows = approval ? CodeTuiApproval.rows(approval) : [];
    if (!approval || !rows.length) return;
    this.#picker = null;
    this.#genericPicker = null;
    this.#overlay = { title: CodeTuiApproval.title(approval), text: "", rows };
    this.#overlayAt = 0;
    this.#host.render();
  };

  dismiss() {
    this.#lines = null;
    this.#overlay = null;
    this.#overlayAt = 0;
    this.#picker = null;
    this.#genericPicker = null;
    this.#host.render();
  }
}
