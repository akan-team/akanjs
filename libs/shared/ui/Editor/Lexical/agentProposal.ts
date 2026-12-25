import type { LexicalCommand } from "lexical";

import type { RichBlockOp } from "./plugins/agentRichPlugin.command";

export interface AgentEditProposal {
  op: RichBlockOp;
  index: number;
  to: number;
  markdown: string;
  find: string | null;
  targetRange: () => Range | null;
  //? Why nothing was written, as when the person changed the blocks since. The proposal keeps its words for them to read.
  apply: () => Promise<string | null>;
  reply: string | null;
}

export interface AgentEditAsk {
  proposal: AgentEditProposal;
  message: string | null;
}

export interface AgentEditWrite {
  targetRange: () => Range | null;
  undo: () => Promise<string | null>;
}

//? Commands, not props or context: a plugin injected through `plugins` mounts beside AgentRichPlugin, never around it. With no handler an edit is written at once and nobody is asked.
//? Plain `{ type }`, all lexical's createCommand builds: importing it put lexical on every page that loads the Editor barrel.
export const PROPOSE_AGENT_EDIT_COMMAND: LexicalCommand<AgentEditProposal> = { type: "PROPOSE_AGENT_EDIT_COMMAND" };
export const ASK_AGENT_EDIT_COMMAND: LexicalCommand<AgentEditAsk> = { type: "ASK_AGENT_EDIT_COMMAND" };
export const WROTE_AGENT_EDIT_COMMAND: LexicalCommand<AgentEditWrite> = { type: "WROTE_AGENT_EDIT_COMMAND" };

export const isAgentEditTool = (name: string) => /^edit[A-Z]\w*BlocksOn[A-Z]\w*$/.test(name);
