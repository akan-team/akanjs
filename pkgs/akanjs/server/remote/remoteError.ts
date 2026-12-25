import { AkanError } from "akanjs/base";

export type RemoteErrorCode =
  | "remoteUrlRejected"
  | "remoteUnauthorized"
  | "remoteUnavailable"
  | "remoteTooLarge"
  | "remoteProtocol"
  | "remoteOAuth";

export interface RemoteErrorData {
  challenge?: string;
  status?: number;
  /** The request never reached the remote, so nothing it asks for was done there. */
  unsent?: boolean;
  /** The code a token endpoint refused with (RFC 6749 §5.2), such as `invalid_client`. */
  oauthError?: string;
}

export class RemoteError extends AkanError<RemoteErrorCode, RemoteErrorData> {
  constructor(code: RemoteErrorCode, message: string, data?: RemoteErrorData) {
    super(code, message, { statusCode: code === "remoteUnauthorized" ? 401 : 502, ...(data ? { data } : {}) });
    this.name = "RemoteError";
  }
}

export const clipRemoteText = (text: string, max = 300): string =>
  text.length > max ? `${text.slice(0, max)}…` : text;
