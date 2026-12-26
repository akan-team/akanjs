/** @internal */
export interface BuilderRpcTimeout extends Error {
  timeoutMs: number;
}

/** @internal */
export interface BuilderRpcUnavailable extends Error {
  kind: "unavailable";
}

export class BuilderRpcFailure {
  static isTimeout(error: unknown): error is BuilderRpcTimeout {
    return error instanceof Error && "timeoutMs" in error;
  }

  static isUnavailable(error: unknown): error is BuilderRpcUnavailable {
    return error instanceof Error && "kind" in error && error.kind === "unavailable";
  }
}
