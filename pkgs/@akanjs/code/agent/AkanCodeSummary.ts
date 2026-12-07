import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  type AgentSession,
  type CompactionResult,
  convertToLlm,
  type ExtensionAPI,
  type FileOperations,
  type InlineExtension,
  type SessionBeforeCompactEvent,
  type SessionBeforeCompactResult,
  type SessionEntry,
  serializeConversation,
} from "@earendil-works/pi-coding-agent";
import { codeAgentTextOf } from "./codeAgentRepair";

type Usage = NonNullable<CompactionResult["usage"]>;
type StreamFn = AgentSession["agent"]["streamFunction"];

export interface AkanCodeSummaryAnswer {
  text: string;
  usage?: Usage;
  /** Why the call produced no usable text: an error, a cut-off answer or a tool call. */
  failure?: string;
}

export interface AkanCodeSummaryRuntime {
  complete: (system: string, prompt: string, signal: AbortSignal) => Promise<AkanCodeSummaryAnswer>;
  /** Where the turns a summary replaces are written out, or undefined when the session keeps no files. */
  transcriptDir: () => string | undefined;
  /** How many characters of the user's own messages a summary carries word for word. */
  humanBudget: () => number;
}

/** Stored on the compaction entry, so the next summary merges this one's model-written part, not its quotations. */
export interface AkanCodeSummaryDetails {
  readFiles: string[];
  modifiedFiles: string[];
  akanSummary: { digest: string; fallback: boolean; transcript?: string };
}

const system =
  "You write context checkpoints: a summary another model reads to continue the work without the conversation. You never continue the conversation, call a tool or answer the user.";

const sectionGuide: [string, string][] = [
  ["Original request", "What the user asked for in the first place, and how the goal changed since."],
  ["Constraints", 'Every rule, preference and limit the user set, or "(none)".'],
  ["Done", "What was finished and decided, with exact file paths, names and values."],
  ["Errors and fixes", 'Each error met and how it was resolved or worked around, or "(none)".'],
  ["Remaining work", "What is still left to do for the request."],
  ["Current work", "What was being done right before this point, precisely enough to resume it."],
  ["Next step", "The single next action."],
];

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The compaction summary as a contract: fixed sections checked before the summary is kept, the user's own messages
 * carried word for word, and the replaced turns written to a file the agent may read. When the model cannot produce
 * a valid summary, a mechanical one keeps the quotations, the files and the transcript instead of keeping nothing.
 */
export class AkanCodeSummary {
  static readonly sections = sectionGuide.map(([name]) => name);
  static readonly minChars = 400;
  static readonly attempts = 3;
  /** A share of the compaction trigger, as OpenWorker sizes it. */
  static readonly humanShare = 0.08;
  static readonly humanFloor = 2_000;
  readonly #runtime: AkanCodeSummaryRuntime;

  constructor(runtime: AkanCodeSummaryRuntime) {
    this.#runtime = runtime;
  }

  extension(): InlineExtension {
    return {
      name: "akan-summary",
      factory: (pi: ExtensionAPI) => {
        pi.on("session_before_compact", async (event) => await this.compact(event));
      },
    };
  }

  async compact(event: SessionBeforeCompactEvent): Promise<SessionBeforeCompactResult> {
    const { preparation, branchEntries, signal } = event;
    const replaced = [...preparation.messagesToSummarize, ...preparation.turnPrefixMessages];
    const conversation = serializeConversation(convertToLlm(replaced));
    const previous = AkanCodeSummary.#previous(branchEntries);
    const previousDigest = previous?.akanSummary?.digest ?? preparation.previousSummary;

    let digest: string | undefined;
    let usage: Usage | undefined;
    let problem: string | undefined;
    for (let attempt = 0; attempt < AkanCodeSummary.attempts && digest === undefined; attempt++) {
      const prompt = AkanCodeSummary.prompt(conversation, previousDigest, event.customInstructions, problem);
      const answer = await this.#runtime.complete(system, prompt, signal).catch((error: unknown) => {
        signal.throwIfAborted();
        return { text: "", failure: `the call failed: ${error instanceof Error ? error.message : String(error)}` };
      });
      signal.throwIfAborted();
      if ("usage" in answer && answer.usage) usage = answer.usage;
      problem = answer.failure ?? AkanCodeSummary.problemOf(answer.text);
      if (!problem) digest = answer.text.trim();
    }

    const transcript = this.#writeTranscript(conversation, branchEntries);
    const human = AkanCodeSummary.humanMessages(
      AkanCodeSummary.humanTexts(branchEntries, preparation.firstKeptEntryId),
      this.#runtime.humanBudget(),
    );
    const files = AkanCodeSummary.files(preparation.fileOps, previous);
    const fallback = digest === undefined;
    const body = digest ?? AkanCodeSummary.fallbackDigest(problem ?? "no answer", previousDigest);
    const details: AkanCodeSummaryDetails = {
      ...files,
      akanSummary: { digest: body, fallback, ...(transcript ? { transcript } : {}) },
    };
    return {
      compaction: {
        summary: AkanCodeSummary.compose(body, human, files, transcript),
        firstKeptEntryId: preparation.firstKeptEntryId,
        tokensBefore: preparation.tokensBefore,
        ...(usage ? { usage } : {}),
        details,
      },
    };
  }

  /** The conversation first and the instructions after it, so the model summarises instead of carrying on. */
  static prompt(conversation: string, previous: string | undefined, focus: string | undefined, rejected?: string) {
    const sections = sectionGuide.map(([name, guide]) => `## ${name}\n${guide}`).join("\n");
    return [
      "Summarize the conversation below for a model that will continue the work without seeing it. Do not continue it.",
      `<conversation>\n${conversation}\n</conversation>`,
      ...(previous ? [`<previous-summary>\n${previous}\n</previous-summary>`] : []),
      `Now write the checkpoint, in the language the user writes in, with exactly these sections, each under its "## " heading:\n\n${sections}`,
      [
        "Keep exact file paths, names, numbers and error messages.",
        "The user's own messages are attached to the checkpoint word for word, so do not quote them at length.",
        ...(previous ? ["Merge the previous summary in: keep what still holds, and move finished work to Done."] : []),
        ...(focus ? [`Additional focus: ${focus}`] : []),
        ...(rejected
          ? [`Your previous checkpoint was rejected because ${rejected}. Write every section in full.`]
          : []),
      ].join(" "),
    ].join("\n\n");
  }

  /** Why a model-written checkpoint cannot be kept, or undefined when it can. */
  static problemOf(text: string) {
    const trimmed = text.trim();
    const missing = AkanCodeSummary.sections.filter(
      (name) => !new RegExp(`^#{1,3}\\s*${escapeRegExp(name)}\\b`, "im").test(trimmed),
    );
    if (missing.length) return `it lacks the sections ${missing.join(", ")}`;
    if (trimmed.length < AkanCodeSummary.minChars)
      return `it is ${trimmed.length} characters, under the ${AkanCodeSummary.minChars} a checkpoint needs`;
    return undefined;
  }

  /** The user's messages before the kept tail, oldest first; the tail itself is still sent as it was. */
  static humanTexts(entries: SessionEntry[], firstKeptEntryId: string) {
    const kept = entries.findIndex((entry) => entry.id === firstKeptEntryId);
    return (kept < 0 ? entries : entries.slice(0, kept)).flatMap((entry) => {
      if (entry.type !== "message" || entry.message.role !== "user") return [];
      const { content } = entry.message;
      const images = Array.isArray(content) ? content.filter((part) => part.type === "image").length : 0;
      const text = [codeAgentTextOf(content).trim(), images ? `[${images} image${images > 1 ? "s" : ""}]` : ""]
        .filter(Boolean)
        .join("\n");
      return text ? [text] : [];
    });
  }

  /** The first message always, then the newest ones that fit the budget; the gap between them is counted. */
  static humanMessages(texts: string[], budget: number) {
    const [first, ...rest] = texts;
    if (first === undefined) return "";
    const pinned = AkanCodeSummary.clip(first, budget);
    let left = budget - pinned.length;
    let from = rest.length;
    while (from > 0 && (rest[from - 1]?.length ?? 0) <= left) {
      from -= 1;
      left -= rest[from]?.length ?? 0;
    }
    const omitted = from;
    const quoted = [
      `### Message 1\n${pinned}`,
      ...(omitted
        ? [`(${omitted} message${omitted > 1 ? "s" : ""} after the first are left out; the transcript has them.)`]
        : []),
      ...rest.slice(from).map((text, index) => `### Message ${from + index + 2}\n${text}`),
    ];
    return `## Human messages\nThe user's messages before this point, word for word, oldest first.\n\n${quoted.join("\n\n")}`;
  }

  /** Head and tail of an over-long text, with the cut counted between them. */
  static clip(text: string, max: number) {
    if (text.length <= max) return text;
    const head = Math.floor(max * 0.7);
    const tail = Math.max(0, max - head - 40);
    return `${text.slice(0, head)}\n[… ${text.length - head - tail} characters cut …]\n${text.slice(text.length - tail)}`;
  }

  // The engine carries file lists over only from its own compactions, so this one carries its own.
  static files(fileOps: FileOperations, previous: Partial<AkanCodeSummaryDetails> | undefined) {
    const modified = new Set([...(previous?.modifiedFiles ?? []), ...fileOps.written, ...fileOps.edited]);
    const read = new Set([...(previous?.readFiles ?? []), ...fileOps.read].filter((file) => !modified.has(file)));
    return { readFiles: [...read].sort(), modifiedFiles: [...modified].sort() };
  }

  static fallbackDigest(problem: string, previous: string | undefined) {
    return [
      `## Summary unavailable\nNo usable summary could be written (${problem}), so the earlier turns were dropped from the context. The user's messages, the files touched and the transcript below are what remains of them: read the transcript before redoing work.`,
      ...(previous ? [`## Earlier summary\n${previous}`] : []),
    ].join("\n\n");
  }

  static compose(
    digest: string,
    human: string,
    files: { readFiles: string[]; modifiedFiles: string[] },
    transcript: string | undefined,
  ) {
    const list = (paths: string[]) => (paths.length ? paths.join(", ") : "(none)");
    return [
      digest,
      ...(human ? [human] : []),
      `## Files\nModified: ${list(files.modifiedFiles)}\nRead: ${list(files.readFiles)}`,
      ...(transcript
        ? [
            `## Transcript\nThe turns this summary replaces are written out in ${transcript}, and earlier compactions' in the same folder. Read or grep them when a detail is missing.`,
          ]
        : []),
    ].join("\n\n");
  }

  #writeTranscript(conversation: string, entries: SessionEntry[]) {
    const dir = this.#runtime.transcriptDir();
    if (!dir) return undefined;
    const index = entries.filter((entry) => entry.type === "compaction").length + 1;
    const file = path.join(dir, `compaction-${index}.txt`);
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(file, `${conversation}\n`);
      return file;
    } catch {
      // A summary without its transcript still beats none: the context has to shrink either way.
      return undefined;
    }
  }

  // The engine's own compactions store the same two file lists, so either kind of entry passes them on.
  static #previous(entries: SessionEntry[]): Partial<AkanCodeSummaryDetails> | undefined {
    const entry = entries.findLast((candidate) => candidate.type === "compaction");
    if (entry?.type !== "compaction" || !entry.details || typeof entry.details !== "object") return undefined;
    const details = entry.details as Partial<AkanCodeSummaryDetails>;
    const paths = (value: unknown) => (Array.isArray(value) ? value.filter((item) => typeof item === "string") : []);
    return {
      readFiles: paths(details.readFiles),
      modifiedFiles: paths(details.modifiedFiles),
      ...(typeof details.akanSummary?.digest === "string" ? { akanSummary: details.akanSummary } : {}),
    };
  }

  /** One summary call through the session's own stream, so a proxy, its key and the model's routing all apply. */
  static runtimeOf(
    session: () => AgentSession | undefined,
    options: Omit<AkanCodeSummaryRuntime, "complete">,
  ): AkanCodeSummaryRuntime {
    return {
      ...options,
      complete: async (systemPrompt, prompt, signal) => {
        const current = session();
        const model = current?.model;
        if (!current || !model) return { text: "", failure: "no model is selected" };
        // What the engine's `normalizeContext` builds; that helper lives in a package this one does not depend on.
        const context = {
          messages: [
            { role: "system", content: systemPrompt, timestamp: 0 },
            { role: "user", content: [{ type: "text", text: prompt }], timestamp: Date.now() },
          ],
        } as unknown as Parameters<StreamFn>[1];
        const level = current.thinkingLevel;
        const stream = await current.agent.streamFunction(model, context, {
          signal,
          cacheRetention: "none",
          sessionId: current.sessionId,
          ...(model.reasoning && level && level !== "off" ? { reasoning: level } : {}),
        });
        const answer = await stream.result();
        const text = codeAgentTextOf(answer.content);
        if (answer.stopReason === "error" || answer.stopReason === "aborted")
          return { text, usage: answer.usage, failure: `the call failed: ${answer.errorMessage ?? answer.stopReason}` };
        if (answer.stopReason === "length")
          return { text, usage: answer.usage, failure: "it was cut off by the output limit" };
        if (answer.content.some((block) => block.type === "toolCall"))
          return { text, usage: answer.usage, failure: "it called a tool instead of writing" };
        return { text, usage: answer.usage };
      },
    };
  }
}
