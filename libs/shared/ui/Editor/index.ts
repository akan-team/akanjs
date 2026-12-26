import { Rich, RichContent } from "./index_";
import { StaticContent } from "./StaticContent";

export type { ContentBlocks } from "./StaticContent";

export const Editor = {
  Rich,
  RichContent,
  StaticContent,
};

export { ContentHtml, type ContentHtmlOptions, type ContentStandIns } from "./contentHtml.util";
export {
  type AgentEditAsk,
  type AgentEditProposal,
  type AgentEditWrite,
  ASK_AGENT_EDIT_COMMAND,
  isAgentEditTool,
  PROPOSE_AGENT_EDIT_COMMAND,
  WROTE_AGENT_EDIT_COMMAND,
} from "./Lexical/agentProposal";
export { dropEditorPlugin } from "./Lexical/drop";
export type { EditorDropped, EditorDropSource } from "./Lexical/drop.type";
export type { EditorCollab } from "./Lexical/editor.type";
export { emptinessEditorPlugin } from "./Lexical/emptiness";
export type { EditorFeature, EditorFeatureKey } from "./Lexical/feature";
export { editorFeatureKeys } from "./Lexical/feature";
export { focusEditorPlugin } from "./Lexical/focus";
export { insertToolsEditorPlugin } from "./Lexical/insertTools";
export { mentionEditorPlugin, mentionLinkEditorPlugin } from "./Lexical/mention";
export type { LinkedMention, MentionCandidate, MentionLinkReader, MentionSource } from "./Lexical/mention.type";
export type { EditorPlugin, EditorSlashGroup, EditorSlashOption } from "./Lexical/plugin";
export type { EditorInsertTools } from "./Lexical/plugins/InsertToolsPlugin";
export { editorOverlayLayer } from "./Lexical/overlayLayer";
export { hasEditorContent } from "./Lexical/softGuard";
export { submitEditorPlugin } from "./Lexical/submit";
export { mentionChip } from "./Lexical/theme";
