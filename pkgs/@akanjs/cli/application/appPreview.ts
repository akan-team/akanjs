import { mkdir } from "node:fs/promises";
import path from "node:path";
import { DevPort } from "@akanjs/devkit/akanApp/devPort";
import { type App, CliError, type OrderedValue } from "@akanjs/devkit/command";
import {
  PreviewChrome,
  type PreviewEngine,
  type PreviewSession,
  type PreviewStep,
  PreviewView,
} from "@akanjs/devkit/preview";
import { GitStatus } from "@akanjs/devkit/workspace/gitStatus";
import type { LogRecord } from "akanjs/common";
import { ApplicationRunner } from "./application.runner";
import { PreviewPlan } from "./previewPlan";
import { type AppPreviewPage, type AppPreviewReport, PreviewReport } from "./previewReport";
import { PreviewServer } from "./previewServer";
import { PreviewSignIn } from "./previewSignIn";

export interface AppPreviewOptions {
  paths?: string[];
  changed?: boolean;
  csr?: boolean;
  engine?: PreviewEngine | null;
  screenshot?: boolean;
  desktop?: boolean;
  keep?: boolean;
  timeoutMs?: number;
  /** Handed to `preview.signIn`, for an app with more than one kind of account. */
  as?: string | null;
  anonymous?: boolean;
  waitFor?: string | null;
  click?: OrderedValue[];
  /** `<selector>=<text>` pairs. */
  type?: OrderedValue[];
  /** Handed what stops the server this preview started, which is in a process group no signal of this one reaches. */
  onServerStarted?: (stop: () => Promise<void>) => void;
}

export class AppPreview {
  static readonly mobileViewport = { width: 390, height: 844 };
  static readonly desktopViewport = { width: 1280, height: 800 };
  static readonly settleMs = 1_000;
  //? A client report travels page → replica → gateway log hub → this socket after the page read.
  static readonly logGraceMs = 300;
  //? A server this preview started still builds the client registry, and the first page waits for it.
  static readonly firstBuildMs = 30_000;

  static async run(app: App, options: AppPreviewOptions = {}): Promise<AppPreviewReport> {
    const engine = options.engine ?? PreviewChrome.backend;
    const unavailable = PreviewView.unavailableReason(engine);
    if (unavailable) throw new Error(unavailable);
    const steps = AppPreview.stepsOf(options.click, options.type);
    const changed = options.changed ? await AppPreview.#changedPages(app) : { paths: [], skipped: [] };
    const port = (await DevPort.runningOf(app))?.port ?? (await app.getDevPort());
    const origin = `http://localhost:${port}`;
    const plan = await PreviewPlan.planOf(app, options, changed, origin);
    const root = app.workspace.workspaceRoot;
    const previewDir = path.join(ApplicationRunner.runtimeDirOf(app), "preview");
    const started = (await ApplicationRunner.answers(origin, app.name, root))
      ? null
      : await PreviewServer.start(app, port, previewDir, !!options.keep);
    let stopping: Promise<void> | null = null;
    const stopStarted = async () => {
      if (started && !options.keep) await (stopping ??= PreviewServer.stop(started.proc));
    };
    if (started && !options.keep) options.onServerStarted?.(stopStarted);
    const viewport = options.desktop ? AppPreview.desktopViewport : AppPreview.mobileViewport;
    const report: AppPreviewReport = {
      app: app.name,
      origin,
      engine,
      viewport,
      server: started ? (options.keep ? "kept" : "started") : "running",
      serverPid: started?.proc.pid ?? null,
      serverLog: started ? path.relative(root, started.logPath) : null,
      logsRead: false,
      signedIn: null,
      anonymous: options.anonymous === true,
      skipped: changed.skipped,
      notes: plan.notes,
      pages: [],
    };
    try {
      if (started) await PreviewServer.waitBooted(started);
      const session = await PreviewSignIn.sessionOf(app, options, origin);
      if (session) report.signedIn = `preview.signIn${options.as ? ` as ${options.as}` : ""}`;
      const records: LogRecord[] = [];
      const tail = await AppPreview.#tail(app, records);
      report.logsRead = !!tail;
      try {
        for (const pagePath of plan.paths) {
          const mark = records.length;
          const page = await AppPreview.#probe(origin, pagePath, {
            engine,
            viewport,
            session,
            steps,
            screenshot: options.screenshot ? path.join(previewDir, PreviewPlan.screenshotName(pagePath)) : null,
            timeoutMs: (options.timeoutMs ?? 60_000) + (started && !report.pages.length ? AppPreview.firstBuildMs : 0),
            waitFor: options.waitFor ?? undefined,
          });
          if (tail) await Bun.sleep(AppPreview.logGraceMs);
          PreviewReport.attribute(page, records.slice(mark));
          if (page.screenshot) page.screenshot = path.relative(root, page.screenshot);
          report.pages.push(page);
        }
      } finally {
        tail?.close();
      }
      return report;
    } finally {
      await stopStarted();
      if (options.keep) started?.proc.unref();
    }
  }

  static stepsOf(click: OrderedValue[] = [], type: OrderedValue[] = []): PreviewStep[] {
    const clicks = click.map(({ at, value }) => ({ at, step: { action: "click" as const, selector: value } }));
    const typed = type.map(({ at, value }) => ({ at, step: AppPreview.#typeStep(value) }));
    return [...clicks, ...typed].sort((a, b) => a.at - b.at).map(({ step }) => step);
  }

  //? A selector may hold `=` itself (`input[name=email]`), so the text starts at the first one outside brackets and quotes.
  static #typeStep(pair: string): PreviewStep {
    let depth = 0;
    let quote = "";
    for (let idx = 0; idx < pair.length; idx++) {
      const char = pair[idx] as string;
      if (char === "\\") idx++;
      else if (quote) quote = char === quote ? "" : quote;
      else if (char === '"' || char === "'") quote = char;
      else if (char === "[" || char === "(") depth++;
      else if (char === "]" || char === ")") depth--;
      else if (char === "=" && depth === 0) {
        const selector = pair.slice(0, idx).trim();
        const text = pair.slice(idx + 1);
        if (selector && text) return { action: "type", selector, text };
        break;
      }
    }
    throw new CliError(
      "usage",
      `--type takes <selector>=<text>, e.g. --type 'input[name=email]=a@b.co'; got "${pair}".`,
    );
  }

  static async #probe(
    origin: string,
    pagePath: string,
    {
      engine,
      viewport,
      session,
      steps,
      screenshot,
      timeoutMs,
      waitFor,
    }: {
      engine: PreviewEngine;
      viewport: { width: number; height: number };
      session: PreviewSession | null;
      steps: PreviewStep[];
      screenshot: string | null;
      timeoutMs: number;
      waitFor?: string;
    },
  ): Promise<AppPreviewPage> {
    const url = PreviewPlan.probeUrlOf(origin, pagePath).toString();
    const at = Date.now();
    const page: AppPreviewPage = {
      path: pagePath,
      url,
      finalUrl: url,
      status: null,
      title: "",
      text: "",
      ms: 0,
      failed: true,
      error: null,
      pageErrors: [],
      clientReports: [],
      serverErrors: [],
      consoleErrors: [],
      consoleWarnings: [],
      domFindings: [],
      stepError: null,
      visited: [],
      signInWall: false,
      screenshot: null,
    };
    try {
      const probe = await PreviewView.probe(url, {
        engine,
        ...viewport,
        session,
        screenshot: !!screenshot,
        timeoutMs,
        settleMs: AppPreview.settleMs,
        steps,
        waitFor,
      });
      Object.assign(page, {
        finalUrl: probe.finalUrl,
        status: probe.status,
        title: probe.title,
        text: probe.text,
        pageErrors: probe.pageErrors,
        consoleErrors: probe.consoleErrors,
        consoleWarnings: probe.consoleWarnings,
        domFindings: probe.domFindings,
        stepError: probe.stepError,
        visited: probe.visited,
        signInWall: PreviewReport.stoppedAtSignIn(url, probe.finalUrl, probe.signInForm),
      });
      if (screenshot && probe.screenshot) {
        await mkdir(path.dirname(screenshot), { recursive: true });
        await Bun.write(screenshot, Buffer.from(probe.screenshot, "base64"));
        page.screenshot = screenshot;
      }
      page.failed =
        (page.status !== null && page.status >= 400) ||
        page.stepError !== null ||
        page.pageErrors.length > 0 ||
        page.consoleErrors.length > 0;
    } catch (error) {
      page.error = error instanceof Error ? error.message : String(error);
    }
    page.ms = Date.now() - at;
    return page;
  }

  static async #changedPages(app: App) {
    const root = app.workspace.workspaceRoot;
    const changes = (await GitStatus.changesIn(root)) ?? [];
    const files = changes.filter((change) => !change.code.includes("D")).map((change) => path.join(root, change.file));
    const { preview = {} } = await app.getConfig();
    return PreviewPlan.changedPages(await app.getRouteSources(), files, preview.examples);
  }

  static async #tail(app: App, records: LogRecord[]) {
    const { LogTailClient } = await import("akanjs/server/logging/logTailClient");
    const socketPath = LogTailClient.socketPath(ApplicationRunner.runtimeDirOf(app));
    try {
      const client = await LogTailClient.connect(socketPath, { onRecord: (entry) => void records.push(entry.record) });
      await client.subscribe({ level: "error" });
      return client;
    } catch {
      return null;
    }
  }
}
