import type { FetchPolicy } from "akanjs/common";
import { FetchClientError } from "./fetchClientError";

export const assertStreamable = (key: string, option: FetchPolicy | undefined, bridged: boolean) => {
  if (bridged)
    throw new FetchClientError(
      "streamUnavailable",
      `${key} streams bytes, which an MCP App view cannot receive: its host relays tool calls, not files.`,
    );
  if (option?.idempotencyKey)
    throw new FetchClientError(
      "streamNotReplayable",
      `${key} streams its answer, which no idempotencyKey can replay: call it without one`,
      { statusCode: 400 },
    );
};
