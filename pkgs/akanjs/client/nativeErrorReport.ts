import { type KeptEnd, runEnds, runEndsSent } from "@akanjs/native/core";
import { getHomeServerOrigin } from "akanjs/base";
import { isAnswered } from "../common/answeredFailure";
import type { BrowserErrorKind, BrowserErrorShell } from "../signal/browserError";
import type { ClientErrorSession } from "./clientErrorSession";
import { desktopPlatform, nativePlatform } from "./nativeHost";

export class NativeErrorReport {
  static readonly path = "/_akan/client-report";
  //? A page may send five reports in half an hour, its own errors among them.
  static readonly #endsAtOnce = 3;
  static readonly #ended: Record<KeptEnd["kind"], string> = {
    crash: "The app's native code crashed",
    hang: "The app stopped answering and the system ended it",
    memory: "The system ended the app in front for its memory",
    start: "The app did not start",
    page: "The page's own process ended or stopped answering",
    unclean: "The app ended without quitting",
  };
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
    NativeErrorReport.#reportEnds(shell).catch(() => undefined);
  }

  static report(error: unknown, kind: BrowserErrorKind, shell: BrowserErrorShell) {
    NativeErrorReport.#open(shell).then(
      (session) => session.send(error, kind, null),
      () => null,
    );
  }

  static async #reportEnds(shell: BrowserErrorShell) {
    for (const end of (await runEnds()).slice(-NativeErrorReport.#endsAtOnce)) {
      const session = await NativeErrorReport.#open(shell);
      if (!(await session.send(NativeErrorReport.#fieldsOf(end), "crash", null))) return;
      await runEndsSent([end]);
    }
  }

  static #fieldsOf({ kind, name, stack, version, build, bundle, at, count }: KeptEnd) {
    const ran = `${version} (${build})${bundle ? `, web bundle ${bundle}` : ""}`;
    const time = new Date(at);
    const last = `last at ${Number.isNaN(time.getTime()) ? "an unknown time" : time.toISOString()}`;
    return {
      name,
      message: `${NativeErrorReport.#ended[kind]} in ${ran}`,
      stack: [count > 1 ? `${count} times, ${last}` : last, ...(stack ? [stack] : [])].join("\n"),
    };
  }

  static #open(shell: BrowserErrorShell): Promise<ClientErrorSession> {
    //? Security: a shell's crash reports go to the server it shipped with, never one the app switched to.
    NativeErrorReport.#session ??= import("./clientErrorSession").then(
      ({ ClientErrorSession }) =>
        new ClientErrorSession({ url: `${getHomeServerOrigin()}${NativeErrorReport.path}`, shell }),
    );
    return NativeErrorReport.#session;
  }

  static reset() {
    NativeErrorReport.#session = null;
  }
}
