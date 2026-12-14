import { AkanError } from "akanjs/base";

export type UiErrorCode =
  | "noAgentSession"
  | "unknownTool"
  | "toolRefused"
  | "invalidSignalArg"
  | "missingRenderItem"
  | "sliceMismatch";

export class UiError extends AkanError<UiErrorCode> {}
