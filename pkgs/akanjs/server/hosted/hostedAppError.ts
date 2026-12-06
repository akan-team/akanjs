import { AkanError } from "akanjs/base";

export type HostedAppErrorCode = "hostedAppNotFound" | "hostedAppStartFailed" | "hostedAppStopped";

export class HostedAppError extends AkanError<HostedAppErrorCode> {}
