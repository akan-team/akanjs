import { AkanError } from "akanjs/base";

export type UiErrorCode =
  | "noAgentSession"
  | "unknownTool"
  | "toolRefused"
  | "invalidSignalArg"
  | "missingRenderItem"
  | "sliceMismatch"
  | "pictureNotRead";

export class UiError extends AkanError<UiErrorCode> {}
