import { AkanError } from "akanjs/base";

export type AgentSurfaceErrorCode =
  | "unknownStateKey"
  | "stateKeyNotRead"
  | "unmaskedState"
  | "imageUnviewable"
  | "imageTooLarge"
  | "navigationKept"
  | "noRoute"
  | "noSection"
  | "nothingNamed"
  | "targetRequired"
  | "imageAbsent"
  | "resourceFailed";

export class AgentSurfaceError extends AkanError<AgentSurfaceErrorCode> {}
