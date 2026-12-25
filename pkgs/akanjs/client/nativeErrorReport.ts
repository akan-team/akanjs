import { getHomeServerOrigin } from "akanjs/base";
import { isAnswered } from "../common/answeredFailure";
import type { BrowserErrorKind, BrowserErrorShell } from "../signal/browserError";
import type { ClientErrorSession } from "./clientErrorSession";
import { desktopPlatform, nativePlatform } from "./nativeHost";

export class NativeErrorReport {
  static readonly path = "/_akan/client-report";
  static #session: Promise<ClientErrorSession> | null = null;

  static listen() {
    const shell = nativePlatform() ?? desktopPlatform();
    if (!shell || typeof window === "undefined") return;
    window.addEventListener("error", (event) => {
      if (event.error) NativeErrorReport.report(event.error, "error", shell);
    });
    window.addEventListener("unhandledrejection", (event) => {
      if (!isAnswered(event.reason)) NativeErrorReport.report(event.reason, "rejection", shell);
    });
  }

  static report(error: unknown, kind: BrowserErrorKind, shell: BrowserErrorShell) {
    //? Security: a shell's crash reports go to the server it shipped with, never one the app switched to.
    NativeErrorReport.#session ??= import("./clientErrorSession").then(
      ({ ClientErrorSession }) =>
        new ClientErrorSession({ url: `${getHomeServerOrigin()}${NativeErrorReport.path}`, shell }),
    );
    NativeErrorReport.#session.then(
      (session) => session.send(error, kind, null),
      () => null,
    );
  }

  static reset() {
    NativeErrorReport.#session = null;
  }
}
