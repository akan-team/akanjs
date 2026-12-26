import { AkanError } from "akanjs/base";
export type RedirectMethod = "replace" | "push";
export type RedirectStatus = 303 | 307 | 308;
export interface RedirectOptions {
  method?: RedirectMethod;
  status?: RedirectStatus;
  /** As `RouteOptions.external`; a target it refuses redirects to the index path instead. */
  external?: boolean;
}

export class AkanRedirectError extends AkanError<"redirect"> {
  readonly digest = "AKAN_REDIRECT";
  constructor(
    readonly location: string,
    readonly method: RedirectMethod = "replace",
    readonly status: RedirectStatus = 307,
  ) {
    super("redirect", `Redirect to ${location}`, { statusCode: status });
    this.name = "AkanRedirectError";
  }
}

export class AkanNotFoundError extends AkanError<"notFound"> {
  readonly digest = "AKAN_NOT_FOUND";
  constructor() {
    super("notFound", "Not found", { statusCode: 404 });
    this.name = "AkanNotFoundError";
  }
}

//? Raised below a route after the first byte, a not-found or redirect is the host's to answer; its subtree draws nothing.
/** @internal */
export const isRouteControl = (error: unknown) => {
  const digest = (error as { digest?: unknown } | null)?.digest;
  return digest === "AKAN_NOT_FOUND" || (typeof digest === "string" && digest.startsWith("AKAN_REDIRECT"));
};
