import { isAnswered } from "../common/answeredFailure";
import type { BrowserErrorKind } from "../signal/browserError";
import type { ClientErrorSession } from "./clientErrorSession";

export type PageErrorReport = (error: unknown, kind: BrowserErrorKind) => void;

export const pageErrorReporter = (routeIdOf: () => string | null): PageErrorReport | null => {
  const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  //? Only a page the server lets report names its request id, in the document's own `Server-Timing`.
  const requestId = navigation?.serverTiming?.find(({ name }) => name === "akan-report")?.description;
  if (!requestId) return null;
  let session: Promise<ClientErrorSession> | undefined;
  const report: PageErrorReport = (error, kind) => {
    //? A route control's digest starts with `AKAN_`: a redirect or a not-found is no error, so it never loads the sender.
    if (String((error as { digest?: unknown } | null)?.digest).startsWith("AKAN_")) return;
    const routeId = routeIdOf();
    session ??= import("./clientErrorSession").then(
      ({ ClientErrorSession }) => new ClientErrorSession(null, requestId),
    );
    session.then(
      (loaded) => loaded.send(error, kind, routeId),
      //? A line that was down as the first error came must not cost the page its later ones.
      () => {
        session = undefined;
      },
    );
  };
  window.addEventListener("error", (event) => {
    if (event.error) report(event.error, "error");
  });
  window.addEventListener("unhandledrejection", (event) => {
    if (!isAnswered(event.reason)) report(event.reason, "rejection");
  });
  return report;
};
