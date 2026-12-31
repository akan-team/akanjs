import { AkanError, getEnv } from "akanjs/base";
import { fetch, Translator } from "akanjs/client";
import { FailureCode } from "akanjs/common";
import { httpRunner, type RunnerEvent, type RunnerRequest } from "use-agentic";
import { actionErrorTextKey } from "../../store/actionErrorMessage";

export interface AppTurnOptions {
  fetcher?: typeof globalThis.fetch;
}

// A domain `Err` travels as its `<refName>.error.<key>`: the endpoint has no language to resolve it in, the chat does.
const errorKey = /^[a-zA-Z][A-Za-z0-9]*\.error\.[A-Za-z0-9_]+$/;

type FailedEvent = Extract<RunnerEvent, { type: "error" }>;

//? What a page's own message says of a failure the server hides and of a guard's refusal, both English on the wire.
const textKeyOf = ({ message, code }: FailedEvent): string | null => {
  if (errorKey.test(message)) return message;
  const hidden = [500, 502, 503, 504].find((status) => AkanError.reasonOf(status) === message);
  const statusCode = hidden ?? (code === AkanError.codeOfStatus(403) ? 403 : undefined);
  const key = actionErrorTextKey({ message, statusCode });
  return key === message ? null : key;
};

//? The key goes on as `code` once the text replaces it, so a host still branches on it; an older server sends none.
const readable = (event: FailedEvent, key: string): RunnerEvent => {
  const text = Translator.translateByLocale(Translator.getActiveLocale() ?? "en", key, event.data);
  if (text === key) return event;
  const code = event.code ?? (FailureCode.isKey(event.message) ? event.message : undefined);
  return {
    type: "error",
    message: text,
    ...(code ? { code } : {}),
    ...(event.overflow ? { overflow: event.overflow } : {}),
  };
};

/** One turn of the app's own agent, its errors in the words of the active language. */
export async function* appTurn(request: RunnerRequest, { fetcher }: AppTurnOptions): AsyncGenerator<RunnerEvent> {
  const client = fetch as { runAgentTurn?: unknown; instance?: { jwt?: string | null } };
  if (typeof client.runAgentTurn !== "function") {
    yield { type: "error", message: "No runAgentTurn endpoint is mounted on this app, so the agent cannot answer." };
    return;
  }
  const runner = httpRunner({
    url: `${getEnv().serverHttpUri}/runAgentTurn`,
    headers: (): Record<string, string> => {
      const jwt = client.instance?.jwt;
      return jwt ? { authorization: `Bearer ${jwt}` } : {};
    },
    ...(fetcher ? { fetcher } : {}),
  });
  for await (const event of runner.run(request)) {
    const key = event.type === "error" ? textKeyOf(event) : null;
    if (event.type !== "error" || !key) {
      yield event;
      continue;
    }
    await Translator.ready(Translator.getActiveLocale() ?? "en", key);
    yield readable(event, key);
  }
}
