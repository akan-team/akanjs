"use client";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { st } from "@libs/shared/client";
import { RichEditor, RichMarkdownReader, type RichNodeLike } from "@libs/shared/common";
import { Int } from "akanjs/base";
import {
  $createParagraphNode,
  $createTextNode,
  $getRoot,
  $parseSerializedNode,
  type LexicalNode,
  type SerializedLexicalNode,
} from "lexical";

import { useAgentField } from "../agentField";
import {
  type AgentEditAsk,
  type AgentEditProposal,
  ASK_AGENT_EDIT_COMMAND,
  PROPOSE_AGENT_EDIT_COMMAND,
} from "../agentProposal";
import { nodeLabelsOf, syntaxOf } from "../feature";
import { type FeatureAllowance, FeatureFilter } from "../featureFilter";
import { recallMention } from "../mentionCache";
import {
  $replaceRichEverywhere,
  $replaceRichRange,
  $richBlockText,
  $richReplaceHits,
  $richReplaceRefusal,
  $richSnapshot,
  $richTextCount,
  $spliceRichBlocks,
  type RichBlockOp,
  richBlockOps,
  type RichBlockSnapshot,
  type RichReplaceWrite,
  type RichTextEdit,
  richTextEditIn,
  richTextEditOf,
  richTextSpanOf,
} from "./agentRichPlugin.command";
import { richTargetRangeOf } from "./agentRichPlugin.range";
import {
  countSentence,
  isEmptyRichContent,
  labelledNodesOf,
  revealBlocks,
  richBlockListing,
  richBlocksOf,
} from "./agentRichPlugin.util";
import { announceRichWrite, richChangedRefusal } from "./agentRichPlugin.write";

const $nodeOf = (block: RichNodeLike): LexicalNode => {
  try {
    return $parseSerializedNode(block as SerializedLexicalNode);
  } catch {
    // An island spelled wrong keeps its words rather than failing the whole write with it.
    const text = RichEditor.extractTextFromContent([block]).trim();
    return text ? $createParagraphNode().append($createTextNode(text)) : $createParagraphNode();
  }
};

const $blocksOf = (markdown: string, allowance: FeatureAllowance) =>
  FeatureFilter.blocks(RichMarkdownReader.read(markdown).root.children, allowance, recallMention).map($nodeOf);

interface RichBlockShape {
  type: string;
  tag: string | null;
  text: string;
}

//? A one-block rewrite in plain words goes in as the words that changed: the listing it was written from shows no marks, so a whole-block write would drop the block's bold, links and mentions.
const plainBlockOf = (markdown: string): RichBlockShape | null => {
  const blocks = RichMarkdownReader.read(markdown).root.children as {
    type?: string;
    tag?: string;
    children?: unknown;
  }[];
  const [block] = blocks;
  if (blocks.length !== 1 || !block || (block.type !== "paragraph" && block.type !== "heading")) return null;
  const runs = (Array.isArray(block.children) ? block.children : []) as {
    type?: string;
    format?: number;
    style?: string;
    text?: string;
  }[];
  if (!runs.every((run) => run.type === "text" && !run.format && !run.style)) return null;
  return { type: block.type, tag: block.tag ?? null, text: runs.map((run) => run.text ?? "").join("") };
};

const diffEditOf = (before: RichBlockShape, markdown: string | null | undefined): RichTextEdit | null => {
  const after = plainBlockOf(markdown ?? "");
  return after && after.type === before.type && after.tag === before.tag
    ? richTextEditOf(before.text, after.text)
    : null;
};

interface EditArgs {
  op: RichBlockOp;
  index?: number | null;
  markdown?: string | null;
  to?: number | null;
  find?: string | null;
  replaceWith?: string | null;
  startsWith?: string | null;
}

const editArgsOf = (args: Record<string, unknown>): EditArgs => {
  const textOf = (value: unknown) => (typeof value === "string" ? value : null);
  const numberOf = (value: unknown) => (typeof value === "number" ? value : null);
  return {
    op: args.op as RichBlockOp,
    index: numberOf(args.index),
    markdown: textOf(args.markdown),
    to: numberOf(args.to),
    find: textOf(args.find),
    replaceWith: textOf(args.replaceWith),
    startsWith: textOf(args.startsWith),
  };
};

const proposedReply =
  "The page shows this change to the member as a proposal; nothing is written until they apply it. Say in one short line what you proposed.";

/**
 * Publishes this editor's field to the agent: one markdown write for the whole field, a read/edit
 * pair that addresses its top-level blocks, and a literal replace across every block.
 *
 * Markdown, not the stored JSON: `st.tool` arguments are scalars, and a model authoring Lexical's tree
 * directly would trip `parseEditorState`, which `resolveEditorState` and `ExternalValuePlugin` both
 * swallow — a malformed write would empty the document with no error anywhere.
 *
 * The dialect is the one `RichText` speaks everywhere else, read by `RichMarkdownReader` — so what an agent
 * reads from the store or from MCP, it can write back here unchanged, `akan-node` islands included. What it
 * writes is then brought down to this field's `features` by `FeatureFilter`, the same vocabulary the person
 * typing has, and a node no plugin here registers is left out rather than breaking the document.
 *
 * The whole-field write refuses a field that already holds content unless the caller says the user asked to
 * replace it; the block ops are the way in otherwise, since they leave every other block untouched.
 *
 * Every conversion runs against the live editor rather than against the stored value, which buys three
 * things: `HistoryPlugin` picks it up so ⌘Z undoes an agent edit, `OnChangePlugin` carries it to the store
 * through the same path a keystroke takes, and it is not subject to `ExternalValuePlugin`'s
 * skip-while-focused guard — so a write lands even with the caret in the box.
 */
export const AgentRichPlugin = () => {
  const [editor] = useLexicalComposerContext();
  const { name, blockBase, features, content, commit } = useAgentField();
  const labels = nodeLabelsOf(features);
  const allowance = FeatureFilter.allowanceOf(features);

  st.tool(name, {
    guard: (args) => {
      if (isEmptyRichContent(content(), labels) || args.replaceAll === true) return true;
      const found = labelledNodesOf(content(), labels);
      return [
        `This field already holds content${found.length ? `, including ${countSentence(found)}` : ""}.`,
        "Edit it by block instead; pass replaceAll: true only when the user asked to replace it,",
        "and keep every ```akan-node block exactly as read.",
      ].join(" ");
    },
  })
    .desc(
      [
        "Replace this rich-text field with markdown.",
        `Understood: ${syntaxOf(features)}.`,
        "Anything else is an ```akan-node block holding one node as JSON — keep each exactly as read.",
        blockBase
          ? `To change part of it, use edit${blockBase} or replace${blockBase} instead, and read${blockBase} again before saying it is done.`
          : "",
      ]
        .filter((line) => !!line)
        .join(" "),
    )
    .arg("markdown", String)
    .opt("replaceAll", Boolean)
    .exec(async (markdown) => {
      let written: string[] = [];
      await commit(() => {
        const root = $getRoot();
        root.clear();
        root.append(...$blocksOf(markdown, allowance));
        if (!root.getChildrenSize()) root.append($createParagraphNode());
        written = root.getChildrenKeys();
      });
      await revealBlocks(editor, written);
    });

  st.tool(blockBase ? `read${blockBase}` : null, { settle: false })
    .desc(
      "List this field's top-level blocks as `index type text`. Read before editing by block — an index shifts under insert and remove.",
    )
    .exec(() => richBlockListing(content()));

  const blockOf = (index: number): RichBlockShape | null =>
    editor.getEditorState().read(() => {
      const node = $getRoot().getChildAtIndex(index);
      if (!node) return null;
      const tag = (node.exportJSON() as { tag?: unknown }).tag;
      return { type: node.getType(), tag: typeof tag === "string" ? tag : null, text: $richBlockText(index) };
    });

  const refusalOf = (args: Record<string, unknown>): string | true => {
    const op = args.op as RichBlockOp;
    if (op === "text" && typeof args.replaceWith !== "string") return `"text" needs replaceWith, the words to write.`;
    if (op !== "remove" && op !== "text" && !String(args.markdown ?? "").trim())
      return `"${op}" needs the markdown to write.`;
    if (op === "append") return true;
    const blocks = richBlocksOf(content());
    const count = blocks.length;
    if (!count) return "This field is empty. Append instead, or write the whole field at once.";
    if (typeof args.index !== "number") return `"${op}" needs the index of the block. Read the blocks first.`;
    const last = op === "insert" ? count : count - 1;
    if (args.index < 0 || args.index > last)
      return `This field has ${count} blocks, so "${op}" takes an index of 0 to ${last}.`;
    if (op === "insert") return true;
    const text = blocks[args.index]?.text ?? "";
    if (op === "text") {
      const find = String(args.find ?? "");
      if (!find.trim()) return `"text" needs find, the words to change exactly as block ${args.index} holds them.`;
      return richTextSpanOf(text, find)
        ? true
        : `Block ${args.index} does not hold "${find.slice(0, 40)}". Read the blocks again.`;
    }
    const to = typeof args.to === "number" ? args.to : args.index;
    if (to < args.index || to > count - 1) return `"to" is a block index from ${args.index} to ${count - 1}.`;
    const lead = String(args.startsWith ?? "")
      .replace(/\s+/g, " ")
      .trim();
    return !lead || text.startsWith(lead)
      ? true
      : `Block ${args.index} now starts "${text.slice(0, 40)}": the blocks moved since you read them. Read them again.`;
  };

  const write = async (args: EditArgs, before: RichBlockShape | null, diff: RichTextEdit | null) => {
    const { op, index, markdown, to, find, replaceWith } = args;
    const at = index ?? 0;
    const until = op === "text" ? at : (to ?? at);
    let edit = diff;
    if (diff) {
      if (blockOf(at)?.text !== before?.text) return richChangedRefusal;
    } else {
      const refusal = refusalOf({ ...args });
      if (refusal !== true) return refusal;
      edit = op === "text" ? richTextEditIn(blockOf(at)?.text ?? "", find ?? "", replaceWith ?? "") : null;
      if (op === "text" && !edit) return richChangedRefusal;
    }
    let snapshot: RichBlockSnapshot = { before: [], anchorKey: null };
    let keys: string[] = [];
    await commit(() => {
      const isAdding = op === "append" || op === "insert";
      snapshot = $richSnapshot(op === "append" ? $getRoot().getChildrenSize() : at, isAdding ? null : until);
      if (edit) {
        $replaceRichRange(at, edit);
        keys = [$getRoot().getChildAtIndex(at)?.getKey() ?? ""].filter((key) => !!key);
        return;
      }
      const blocks = op === "remove" ? [] : $blocksOf(markdown ?? "", allowance);
      $spliceRichBlocks(op, at, blocks, until);
      keys = blocks.map((block) => block.getKey());
    });
    if (!edit) await revealBlocks(editor, keys);
    const span = edit?.replacement ? { start: edit.start, end: edit.start + edit.replacement.length } : null;
    announceRichWrite(editor, commit, { snapshot, keys, at, span });
    return null;
  };

  const proposalOf = (args: EditArgs): AgentEditProposal => {
    const { op, index, markdown, to, find, replaceWith } = args;
    const at = index ?? 0;
    const until = op === "text" ? at : (to ?? at);
    const before = op === "text" || (op === "replace" && until === at) ? blockOf(at) : null;
    const diff = !before
      ? null
      : op === "text"
        ? richTextEditIn(before.text, find ?? "", replaceWith ?? "")
        : diffEditOf(before, markdown);
    return {
      op: diff ? "text" : op,
      index: at,
      to: until,
      markdown: (diff ? diff.replacement : op === "text" ? replaceWith : markdown) ?? "",
      find: diff && before ? before.text.slice(diff.start, diff.end) : op === "text" ? (find ?? "") : null,
      targetRange: () => richTargetRangeOf(editor, op, at, until, diff),
      apply: () => write(args, before, diff),
      reply: null,
    };
  };

  const askOf = (proposal: AgentEditProposal) => {
    const ask: AgentEditAsk = { proposal, message: null };
    return editor.dispatchCommand(ASK_AGENT_EDIT_COMMAND, ask) && ask.message ? ask.message : false;
  };

  const confirmOf = (args: Record<string, unknown>) =>
    refusalOf(args) === true ? askOf(proposalOf(editArgsOf(args))) : false;

  st.tool(blockBase ? `edit${blockBase}` : null, { guard: refusalOf, confirm: confirmOf })
    .desc(
      [
        "Change one top-level block of this field, leaving the rest of the document exactly as it is.",
        "`markdown` may span several blocks. Returns the fresh listing, so the indices it reports are current.",
        "A replace or remove takes blocks `index` to `to` at once; `startsWith`, the first words of block `index` as read, refuses the edit if the blocks moved.",
        "`text` swaps the words `find` inside block `index` for `replaceWith`, keeping the block's other words and marks.",
        `To change the same text in many places, call replace${blockBase} once instead.`,
      ].join(" "),
    )
    .arg("op", String, { oneOf: richBlockOps })
    .opt("index", Int)
    .opt("markdown", String)
    .opt("to", Int)
    .opt("find", String)
    .opt("replaceWith", String)
    .opt("startsWith", String)
    .exec(async (op, index, markdown, to, find, replaceWith, startsWith) => {
      const proposal = proposalOf({ op: op as RichBlockOp, index, markdown, to, find, replaceWith, startsWith });
      if (editor.dispatchCommand(PROPOSE_AGENT_EDIT_COMMAND, proposal)) return proposal.reply ?? proposedReply;
      const refusal = await proposal.apply();
      return refusal ?? richBlockListing(content());
    });

  const replaceGuardOf = (args: Record<string, unknown>) =>
    editor.getEditorState().read(() => $richReplaceRefusal(args.find, args.replaceWith));

  const replaceProposalOf = (find: string, replaceWith: string) => {
    const hits = editor.getEditorState().read(() => $richReplaceHits(find));
    const at = hits[0]?.index ?? 0;
    const until = hits.at(-1)?.index ?? at;
    const count = hits.reduce((sum, hit) => sum + hit.count, 0);
    const proposal: AgentEditProposal = {
      op: "text",
      index: at,
      to: until,
      markdown: `“${find}” → “${replaceWith}” (${count})`,
      find,
      targetRange: () => richTargetRangeOf(editor, "replace", at, until, null),
      apply: async () => {
        let written = null as RichReplaceWrite | null;
        await commit(() => {
          written = $replaceRichEverywhere(find, replaceWith);
        });
        if (!written?.count) return richChangedRefusal;
        announceRichWrite(editor, commit, { ...written, span: null });
        return null;
      },
      reply: null,
    };
    return { proposal, count };
  };

  const replaceConfirmOf = (args: Record<string, unknown>) =>
    replaceGuardOf(args) === true
      ? askOf(replaceProposalOf(String(args.find), String(args.replaceWith)).proposal)
      : false;

  st.tool(blockBase ? `replace${blockBase}` : null, { guard: replaceGuardOf, confirm: replaceConfirmOf })
    .desc(
      [
        "Replace every `find` in this field with `replaceWith` in one edit, which one undo reverts; `replaceWith` empty deletes it.",
        "Both are literal text, matched exactly as stored. Marks stay. Only plain text is changed: code, mentions, embeds and a match split by formatting are skipped.",
        "Returns how many were replaced, how many were skipped, and the fresh listing.",
      ].join(" "),
    )
    .arg("find", String)
    .arg("replaceWith", String)
    .exec(async (find, replaceWith) => {
      const { proposal, count } = replaceProposalOf(find, replaceWith);
      if (editor.dispatchCommand(PROPOSE_AGENT_EDIT_COMMAND, proposal)) return proposal.reply ?? proposedReply;
      const refusal = await proposal.apply();
      if (refusal) return refusal;
      const left = replaceWith.includes(find) ? 0 : editor.getEditorState().read(() => $richTextCount(find));
      return [`Replaced ${count}, skipped ${left}.`, richBlockListing(content())].join("\n");
    });
  return null;
};
