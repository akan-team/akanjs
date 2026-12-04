import { isContextOverflow } from "@earendil-works/pi-ai/utils/overflow";
import type { CodeAgentErrorKind, CodeAgentTurnError } from "akanjs/common";

type AssistantMessage = Parameters<typeof isContextOverflow>[0];

//? The engine keeps only the provider's text: Anthropic's SDK writes `402 {"type":"error",…}`, the OpenAI-style
//? providers `402: …` or `OpenAI (402): …`, and a dropped connection names its cause but no status.
const statusPattern = /^\s*(?:[\w .-]*\()?([1-5]\d\d)(?:\))?(?=[\s:]|$)/;
const networkPattern =
  /ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|EPIPE|EHOSTUNREACH|fetch failed|Connection error|socket hang up|network/i;
const quotaPattern = /quota|credit|billing|insufficient|payment|exhausted|spend limit|usage limit/i;
const authPattern = /auth|permission|api[_ -]?key|unauthori[sz]ed|forbidden/i;

const recordOf = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

const codeOf = (text: string) => {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) return undefined;
  try {
    const body = recordOf(JSON.parse(text.slice(start, end + 1)));
    const inner = recordOf(body?.error);
    const code = [inner?.code, inner?.type, body?.code, body?.type].find(
      (entry) => typeof entry === "string" && entry !== "error",
    );
    return typeof code === "string" ? code : undefined;
  } catch {
    return undefined;
  }
};

const kindOf = (message: AssistantMessage, text: string, status?: number, code?: string): CodeAgentErrorKind => {
  const named = `${code ?? ""} ${text}`;
  if (isContextOverflow(message)) return "context";
  if (status === 402 || quotaPattern.test(code ?? "") || (status === 429 && quotaPattern.test(named))) return "quota";
  if (status === 401 || status === 403 || authPattern.test(code ?? "")) return "auth";
  if (status === 429 || /rate.?limit/i.test(named)) return "rate_limit";
  if (status === 503 || status === 529 || /overloaded/i.test(named)) return "overloaded";
  if (status === undefined && networkPattern.test(text)) return "network";
  return "other";
};

export const codeAgentTurnError = (message: AssistantMessage): CodeAgentTurnError => {
  const text = message.errorMessage ?? "";
  const matched = statusPattern.exec(text)?.[1];
  const status = matched ? Number(matched) : undefined;
  const code = codeOf(text);
  return {
    kind: kindOf(message, text, status, code),
    message: text || "The model call failed with no message.",
    ...(status !== undefined ? { status } : {}),
    ...(code ? { code } : {}),
  };
};
