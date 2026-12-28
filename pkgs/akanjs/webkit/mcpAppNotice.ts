import { frameworkLanguageOf, type FrameworkText, frameworkTextIn } from "../common/frameworkText";
import { MCP_SCREEN_REFUSAL } from "../signal/mcp/mcpProtocol";

export const MCP_VIEW_REFUSAL = {
  hostSilent: "The host did not answer this view.",
  notHere: "This screen is not available here.",
  cancelled: "The tool call was cancelled.",
} as const;

const noticeTexts = (): FrameworkText[] => [
  [MCP_SCREEN_REFUSAL.gated, "로그인한 계정으로는 볼 수 없는 화면입니다."],
  [MCP_SCREEN_REFUSAL.notFound, "요청한 화면을 찾을 수 없습니다."],
  [MCP_SCREEN_REFUSAL.failed, "화면을 불러오지 못했습니다."],
  [MCP_VIEW_REFUSAL.hostSilent, "이 화면을 연 앱이 응답하지 않습니다."],
  [MCP_VIEW_REFUSAL.notHere, "여기에서는 볼 수 없는 화면입니다."],
  [MCP_VIEW_REFUSAL.cancelled, "요청이 취소되었습니다."],
];

//? For the person alone: the host and its model are told the English one. A tool's own error stays as it came.
export const mcpAppNotice = (message: string, lang: string): { text: string; lang?: string } => {
  const text = noticeTexts().find(([english]) => english === message);
  if (!text) return { text: message };
  const language = frameworkLanguageOf(lang);
  return { text: frameworkTextIn(language, text), lang: language };
};
