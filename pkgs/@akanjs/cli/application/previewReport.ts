import type { PreviewEngine } from "@akanjs/devkit/preview";
import type { LogRecord } from "akanjs/common";
import { PreviewServer } from "./previewServer";

export interface AppPreviewPage {
  path: string;
  url: string;
  finalUrl: string;
  status: number | null;
  title: string;
  text: string;
  ms: number;
  failed: boolean;
  /** The probe itself gave up, so nothing else on this page was read. */
  error: string | null;
  pageErrors: string[];
  clientReports: string[];
  serverErrors: string[];
  consoleErrors: string[];
  consoleWarnings: string[];
  domFindings: string[];
  /** The `--click` or `--type` that did not happen, or the `--wait-for` they never brought up. */
  stepError: string | null;
  /** Where the page was after its load and after each step. */
  visited: string[];
  /** It stopped at a sign-in form: it shows a password field or landed on a sign-in path, which its own path is not. */
  signInWall: boolean;
  screenshot: string | null;
}

export interface AppPreviewReport {
  app: string;
  origin: string;
  engine: PreviewEngine;
  viewport: { width: number; height: number };
  server: "running" | "started" | "kept";
  serverPid: number | null;
  serverLog: string | null;
  /** False when the app's log socket could not be read, so client and server errors are missing. */
  logsRead: boolean;
  /** How the pages were signed in, `null` when they opened with no session. */
  signedIn: string | null;
  /** Opened under `--anonymous`, so a sign-in form may be what was meant to be checked. */
  anonymous: boolean;
  /** Pages `--changed` reached but did not open, each with why. */
  skipped: string[];
  notes: string[];
  pages: AppPreviewPage[];
}

export class PreviewReport {
  static attribute(page: AppPreviewPage, records: LogRecord[]) {
    const pathnames = new Set([page.finalUrl, ...page.visited].map((url) => new URL(url).pathname));
    for (const record of records) {
      if (record.name === "ClientReport") {
        const href = typeof record.attrs?.href === "string" ? record.attrs.href : null;
        if (href && !pathnames.has(new URL(href, page.finalUrl).pathname)) continue;
        page.clientReports.push(record.message);
      } else page.serverErrors.push(PreviewReport.#firstLines(`[${record.name}] ${record.message}`));
    }
    page.failed ||= page.clientReports.length > 0 || page.serverErrors.length > 0;
  }

  static render(report: AppPreviewReport) {
    const server = {
      running: "already running",
      started: `started for this preview and stopped; its log: ${report.serverLog}`,
      kept: `started for this preview and left running (pid ${report.serverPid}; stop it with \`${PreviewServer.stopArgvOf(report.serverPid ?? 0).join(" ")}\`); its log: ${report.serverLog}`,
    }[report.server];
    const lines = [
      `${report.origin}: ${report.app} dev server, ${server}`,
      `${report.engine}, ${report.viewport.width}x${report.viewport.height}`,
    ];
    if (!report.logsRead) lines.push("The app's log socket did not answer, so client and server errors are not shown.");
    if (report.signedIn) lines.push(`Signed in through ${report.signedIn}.`);
    for (const reason of report.skipped) lines.push(`Not opened: ${reason}.`);
    for (const note of report.notes) lines.push(`Note: ${note}`);
    lines.push("");
    for (const page of report.pages) {
      const verdict = page.failed
        ? "FAIL"
        : page.signInWall
          ? "auth"
          : page.domFindings.length || page.consoleWarnings.length
            ? "warn"
            : "ok";
      const landed = new URL(page.finalUrl).pathname;
      const moved = landed !== new URL(page.url).pathname ? ` -> ${landed}` : "";
      const status = page.status === null ? "---" : String(page.status);
      lines.push(
        `${verdict.padEnd(4)}  ${page.path}${moved}  ${status}  "${page.title}"  ${(page.ms / 1000).toFixed(1)}s`,
      );
      const items: [string, string[]][] = [
        ["error", page.error ? [page.error] : []],
        ["page", page.pageErrors],
        ["step", page.stepError ? [page.stepError] : []],
        ["auth", page.signInWall ? [PreviewReport.signInWallNote(report)] : []],
        ["client", page.clientReports],
        ["server", page.serverErrors],
        ["console", [...page.consoleErrors, ...page.consoleWarnings]],
        ["dom", page.domFindings],
        [
          "text",
          page.text ? [JSON.stringify(page.text.length > 160 ? `${page.text.slice(0, 160)}...` : page.text)] : [],
        ],
        ["screenshot", page.screenshot ? [page.screenshot] : []],
      ];
      for (const [label, entries] of items)
        for (const entry of entries) lines.push(`  ${label}: ${entry.split("\n").join("\n    ")}`);
    }
    const failed = report.pages.filter((page) => page.failed).length;
    const walled = report.pages.filter((page) => page.signInWall).length;
    lines.push(
      "",
      (failed ? `${failed} of ${report.pages.length} page(s) failed.` : `${report.pages.length} page(s) rendered.`) +
        (walled ? ` ${walled} stopped at a sign-in form.` : ""),
    );
    return lines.join("\n");
  }

  static signInWallNote({ app, signedIn, anonymous }: Pick<AppPreviewReport, "app" | "signedIn" | "anonymous">) {
    if (signedIn)
      return `It stopped at a sign-in form although ${signedIn} opened a session: the session may have lapsed, or its account cannot open this page.`;
    if (anonymous) return "It stopped at a sign-in form, opened under --anonymous; its own content was not checked.";
    return `It stopped at a sign-in form, so its own content was not checked. Declare preview.signIn in apps/${app}/akan.config.ts to open the pages signed in, or pass --anonymous when the form is what you meant to check.`;
  }

  //? A segment that names a sign-in page, where the form is the page itself.
  static readonly #signInSegment = /^(sign-?in|sign-?up|log-?in|register|auth|[\w-]*password[\w-]*)$/i;

  static stoppedAtSignIn(url: string, finalUrl: string, signInForm: boolean) {
    const namesSignIn = (address: string) =>
      new URL(address).pathname.split("/").some((segment) => PreviewReport.#signInSegment.test(segment));
    return !namesSignIn(url) && (signInForm || namesSignIn(finalUrl));
  }

  static #firstLines(text: string, count = 6) {
    return text.split("\n").slice(0, count).join("\n").slice(0, 2_000);
  }
}
