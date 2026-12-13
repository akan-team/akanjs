import { AkanError } from "akanjs/base";

export type AgentToolErrorCode =
  | "unsupportedType"
  | "missingArgument"
  | "invalidArgument"
  | "nullNotAllowed"
  | "unknownField";

export class AgentToolError extends AkanError<AgentToolErrorCode> {}
