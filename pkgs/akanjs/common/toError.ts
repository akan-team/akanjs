import { AkanError } from "akanjs/base";
export const toError = (reason: unknown): Error =>
  reason instanceof Error ? reason : new AkanError("nonErrorThrown", String(reason));
