import type { AkanNotFoundError, AkanRedirectError } from "akanjs/client";
import type { ClientManifest } from "../artifact";
import type { RscRenderTrace } from "../shared/ssrTypes";

export interface RscRenderRequest extends RscRenderTrace {
  requestId: string;
  url: string;
  method?: string;
  headers?: Record<string, string>;
  /** Names the manifest to render against; the host sends that manifest itself once per worker process. */
  manifestRevision?: number;
  clientManifest?: ClientManifest;
  prefetch?: boolean;
}

/** @internal */
export function isAkanRedirectError(error: unknown): error is AkanRedirectError {
  return (
    typeof error === "object" &&
    error !== null &&
    "digest" in error &&
    error.digest === "AKAN_REDIRECT" &&
    "location" in error &&
    typeof error.location === "string" &&
    "status" in error &&
    typeof error.status === "number"
  );
}

/** @internal */
export function isAkanNotFoundError(error: unknown): error is AkanNotFoundError {
  return typeof error === "object" && error !== null && "digest" in error && error.digest === "AKAN_NOT_FOUND";
}
