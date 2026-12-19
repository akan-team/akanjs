import { AkanError } from "akanjs/base";

export type TunnelErrorCode = "invalidGateway" | "refused" | "neverConnected";

export class TunnelError extends AkanError<TunnelErrorCode> {}
