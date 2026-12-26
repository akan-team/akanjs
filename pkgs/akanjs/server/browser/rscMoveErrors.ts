import { AkanError } from "../../base/akanError";
import { RedirectCircle } from "../../client/redirectCircle";

export class RscRedirectNavigationStarted extends AkanError<"rscRedirectStarted"> {
  constructor(readonly location: string) {
    super("rscRedirectStarted", "[rscClient] RSC redirect navigation started", { statusCode: 303 });
    this.name = "RscRedirectNavigationStarted";
  }
}

/**
 * A page request nobody of the app answered: `status` is `null` when no answer came or one broke off, a proxy's own
 * status, or what the app itself refused with.
 */
export class RscFetchFailed extends AkanError<"rscFetchFailed"> {
  static readonly #proxyStatuses = new Set([408, 425, 429, 502, 503, 504]);
  //? A string digest, so an answer that breaks off under a page ends in the level's own notice, not in a blank document.
  readonly digest = "AKAN_LINE_LOST";

  constructor(
    readonly status: number | null,
    { cause, isForeign = false }: { cause?: unknown; isForeign?: boolean } = {},
  ) {
    const isUnanswered = status === null || RscFetchFailed.isUnansweredStatus(status);
    const message = isUnanswered ? "base.error.serverUnreachable" : `[rscClient] RSC fetch failed ${status}`;
    super("rscFetchFailed", message, { statusCode: 502, cause });
    this.name = "RscFetchFailed";
    this.#isForeign = isForeign;
  }

  readonly #isForeign: boolean;

  static isUnansweredStatus(status: number): boolean {
    return RscFetchFailed.#proxyStatuses.has(status) || (status >= 520 && status <= 530);
  }

  /** A later try may answer, and a document load now would only trade the page on screen for an error page. */
  static isUnanswered(error: unknown): boolean {
    return (
      error instanceof RscFetchFailed && (error.status === null || RscFetchFailed.isUnansweredStatus(error.status))
    );
  }

  /**
   * Whether a page keeps standing when the read that would renew it ended in `error`: all but another build's page (409)
   * and one that does not decode. A sign-in page in front of the app waits for a press, which loads it as a document.
   */
  static leavesPage(error: unknown): boolean {
    if (!(error instanceof RscFetchFailed)) return typeof (error as { digest?: unknown } | null)?.digest === "string";
    return RscFetchFailed.isUnanswered(error) || error.#isForeign || (error.status ?? 0) >= 500;
  }
}

// Thrown, never turned into a document navigation, which would trade a working page (and an in-page agent's session)
// for a 404. Matched by `name`, not instanceof: the RSC client is inlined into more than one browser bundle.
export class RscRouteNotFound extends AkanError<"routeNotFound"> {
  constructor(readonly href: string) {
    super("routeNotFound", `[rscClient] no route at ${href}`, { statusCode: 404 });
    this.name = "RscRouteNotFound";
  }
}

/** Whether a page itself is what failed: another build's answer (409), or one that does not decode, says it is newer. */
export const isPageFailure = (error: unknown): boolean =>
  error instanceof RscFetchFailed
    ? error.status !== 409
    : AkanError.is(error, "routeNotFound", "redirectCircle") || RscFetchFailed.leavesPage(error);

export const redirectCircleAt = (href: string) =>
  new AkanError(
    "redirectCircle",
    `[rscClient] ${href} was not opened: ${RedirectCircle.limit} pages in a row redirected, each to the next`,
  );
