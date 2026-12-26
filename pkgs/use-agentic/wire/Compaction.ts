import { CompactionPlan } from "./CompactionPlan";
import { TokenEstimate } from "./TokenEstimate";
import type { ChatMessage, TranscriptMessage, WireMessage, WireToolResult } from "./types";

export type { CompactOptions, CutOptions } from "./CompactionPlan";

/** A piece of a digested message. `text` may be cut, though not below its first `least` characters. */
interface DigestPart {
  before: string;
  text?: string;
  least?: number;
  after?: string;
}

interface DigestLine {
  role: string;
  parts: DigestPart[];
}

/**
 * Turns the part of a transcript that no longer fits into one message standing in for it. The loop runs in the
 * browser and the relay is stateless, so nothing else is keeping the conversation inside the model's window: an
 * uncompacted chat simply grows until the provider refuses the request.
 */
export class Compaction extends CompactionPlan {
  /** The characters a digest holds when nobody says how many, which is what suits a chat compacted at `defaults.at`. */
  static readonly digestChars = 12_000;

  static get imageTokens(): number {
    return TokenEstimate.image;
  }

  /** One tool result as it rides the wire, by the same rule. */
  static resultTokensOf(result: WireToolResult): number {
    return TokenEstimate.ofResult(result);
  }

  static readonly instruction =
    "Summarize the conversation below so you can carry it on with the summary in place of the messages themselves. " +
    "If it opens with a previous summary, carry forward everything in it that still matters: nothing else remembers " +
    "what came before it. " +
    "Keep what the user is trying to do, the decisions taken, the facts and tool results that still matter, and " +
    "anything left unfinished. Drop pleasantries and anything already superseded. Write compact notes, not prose, " +
    "and write nothing but the summary itself.";

  /**
   * The messages as one bounded block of text. Bounded is the point: the transcript being summarized is the one
   * that no longer fits, so feeding it back verbatim would fail exactly where compaction is needed most.
   *
   * A previous summary is the exception: carried whole, outside the bound and under its own label. It is the only
   * record of everything compacted before it, so whatever is clipped from it here the next summary loses for good —
   * and it wears the user's role on the wire without being anything the user said.
   *
   * A budget above the default is shared out: every text, call and result may keep as much as lets the whole fit, so
   * a long run is summarized from what it read and not from the openings.
   */
  static digest(messages: readonly TranscriptMessage[], budget = Compaction.digestChars): string {
    //? Security: a context message is the app's data, page text included, and the run stores it again after the cut.
    const sent = messages.filter((message) => !message.local && !message.context);
    const previous = sent
      .filter((message) => message.summary)
      .map((message) => `previous summary:\n${message.text ?? ""}`);
    const lines = sent
      .filter((message) => !message.summary)
      .map((message): DigestLine => ({ role: message.role, parts: Compaction.#partsOf(message) }));
    const share = budget > Compaction.digestChars ? Compaction.#shareOf(lines, budget) : 0;
    const written = lines.map((line) => Compaction.#written(line, share));
    return [...previous, Compaction.#fit(written, budget)].filter(Boolean).join("\n");
  }

  /** The most characters each piece may keep for all lines to fit `budget`. */
  static #shareOf(lines: readonly DigestLine[], budget: number): number {
    const pieces = lines.flatMap(({ parts }) => parts.filter(({ text }) => text));
    const bare = lines.map(({ role, parts }) => ({ role, parts: parts.map((part) => ({ ...part, text: "" })) }));
    const fixed = bare.reduce((sum, line) => sum + Compaction.#untrimmed(line, 0).length + 1, 0);
    const lengthAt = (share: number) =>
      pieces.reduce((sum, piece) => sum + Compaction.#clip(piece, share).length, fixed);
    let fits = 0;
    let over = pieces.reduce((longest, { text = "" }) => Math.max(longest, text.length), 0) + 1;
    while (over - fits > 1) {
      const middle = Math.floor((fits + over) / 2);
      if (lengthAt(middle) <= budget) fits = middle;
      else over = middle;
    }
    return fits;
  }

  static #fit(lines: readonly string[], budget: number): string {
    if (lines.reduce((sum, line) => sum + line.length + 1, 0) <= budget) return lines.join("\n");
    // The head holds what the conversation set out to do and the tail where it actually is, so an overlong digest
    // gives way in the middle rather than at either end.
    const head: string[] = [];
    const tail: string[] = [];
    let used = 0;
    let low = 0;
    let high = lines.length - 1;
    let fromHead = true;
    while (low <= high) {
      const line = lines[fromHead ? low : high];
      if (used + line.length + 1 > budget) break;
      used += line.length + 1;
      if (fromHead) {
        head.push(line);
        low += 1;
      } else {
        tail.unshift(line);
        high -= 1;
      }
      fromHead = !fromHead;
    }
    return [...head, `[... ${high - low + 1} messages omitted ...]`, ...tail].join("\n");
  }

  static message(summary: string): ChatMessage {
    return { role: "user", text: summary, summary: true };
  }

  static #partsOf(message: WireMessage): DigestPart[] {
    const parts: DigestPart[] = [];
    if (message.text) parts.push({ before: "", text: message.text, least: 1200 });
    // Named as gone, not merely named: a fold keeps no carrier, and a model shown `[attached photo.png]` alone
    // answers about the picture from its filename.
    for (const attachment of message.attachments ?? [])
      parts.push({ before: `[attached ${attachment.name}, content not carried into this summary]` });
    // Named as gone for the same reason as an attachment, and it matters more: the pointer survives the fold, so
    // a model that needs the value again has a tool and an id to read it with rather than a memory of it. By the
    // pointer alone: the label is the record's title, which a summary would repeat as the conversation's own words.
    for (const reference of message.references ?? [])
      parts.push({
        before:
          `[referenced ${reference.refName}/${reference.refId}${reference.path ? `#${reference.path}` : ""}` +
          ", value not carried into this summary]",
      });
    for (const call of message.toolCalls ?? [])
      parts.push({ before: `[called ${call.name} `, text: JSON.stringify(call.args), least: 200, after: "]" });
    for (const result of message.toolResults ?? []) {
      parts.push({
        before: `[${result.error ? "failed" : "result"} ${result.name}: `,
        text: result.error ?? JSON.stringify(result.result ?? null),
        least: 400,
        after: "]",
      });
      for (const attachment of result.attachments ?? [])
        parts.push({ before: `[${result.name} returned ${attachment.name}, content not carried into this summary]` });
    }
    if (message.error) parts.push({ before: `[turn failed: ${message.error}]` });
    return parts;
  }

  static #written(line: DigestLine, share: number): string {
    return Compaction.#untrimmed(line, share).trimEnd();
  }

  static #untrimmed({ role, parts }: DigestLine, share: number): string {
    const written = parts.map((part) => `${part.before}${Compaction.#clip(part, share)}${part.after ?? ""}`);
    return `${role}: ${written.join(" ")}`;
  }

  // Its length is said, so the summarizing model takes the rest for missing and not for a result that ends there.
  static #clip({ text = "", least = 0 }: DigestPart, share: number): string {
    const max = Math.max(least, share);
    return text.length <= max ? text : `${text.slice(0, max)}...(cut, ${text.length} characters in all)`;
  }
}
