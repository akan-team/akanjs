import { Logger } from "akanjs/common";
import type { HmrClientReport } from "./hmrProtocol";

interface ParsedReport extends HmrClientReport {
  hint?: string;
}

export class ClientReport {
  static readonly #fieldLimit = 4_000;
  static readonly #stackLines = 6;
  //? Any page can send this frame, so neither escape sequences nor line breaks reach the developer's terminal.
  // eslint-disable-next-line eslint/no-control-regex -- the control characters are what it removes.
  static readonly #controlChars = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g;
  static readonly #lineBreaks = /[\n\u2028\u2029]/g;

  //? React ends the message with the browser's text after a `+` and the server's after a `-`; the page puts the
  //? error's name before it.
  static readonly #textsApart = /^(?:Error: )?Hydration failed[^]*\n\+[ \t]+(\S.*)\n-[ \t]+(\S.*)/;
  static readonly #times = [
    /(?<![\d:])(?:[01]\d|2[0-3]):[0-5]\d(?!\d)|\d:[0-5]\d ?[ap]m\b|오[전후] ?\d|\d시(?![가-힣])/i,
    /(?<!\d)(?:19|20)\d\d(?<between>[-/]|\. ?)(?:0?[1-9]|1[0-2])\k<between>(?:0?[1-9]|[12]\d|3[01])(?!\d)/,
    /(?<!\d)\d\d?\/\d\d?\/(?:19|20)\d\d(?!\d)|\d월 ?\d\d?일/,
    /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d\d?, (?:19|20)\d\d(?!\d)/,
    /\d (?:second|minute|hour|day|week|month|year)s?\b|\d ?(?:초|분|시간|일|주|개월|년) ?(?:전|후|남)/,
  ];
  static readonly #timeHint =
    "The server and the browser wrote two different times: `useNow` of akanjs/webkit gives both the moment the page was " +
    "drawn at, `<Time>` of akanjs/ui writes a date in the visitor's time zone, `i18n.timeZone` sets one zone for all.";

  static parse(value: unknown): ParsedReport | null {
    if (!value || typeof value !== "object") return null;
    const report = value as Partial<HmrClientReport>;
    if (report.type !== "client-report") return null;
    if (report.kind !== "error" && report.kind !== "rejection") return null;
    if (report.client !== "ssr" && report.client !== "csr") return null;
    if (typeof report.message !== "string" || typeof report.href !== "string") return null;
    const texts = ClientReport.#textsApart.exec(report.message)?.slice(1) ?? [];
    const isTime = texts.length > 0 && texts.every((text) => ClientReport.#times.some((time) => time.test(text)));
    return {
      type: "client-report",
      kind: report.kind,
      message: ClientReport.line(report.message),
      href: ClientReport.line(report.href),
      client: report.client,
      ...(typeof report.stack === "string" && report.stack ? { stack: ClientReport.clean(report.stack) } : {}),
      ...(typeof report.platform === "string" ? { platform: ClientReport.line(report.platform) } : {}),
      ...(typeof report.target === "string" ? { target: ClientReport.line(report.target) } : {}),
      ...(isTime ? { hint: ClientReport.#timeHint } : {}),
    };
  }

  static describe(report: ParsedReport) {
    const where = [report.client, report.platform && report.platform !== "web" ? report.platform : null, report.target]
      .filter(Boolean)
      .join(" ");
    const what = report.kind === "rejection" ? "Unhandled rejection" : "Uncaught error";
    const head = `${what} on ${report.href} (${where}): ${report.message}`;
    const frames = (report.stack ?? "")
      .split("\n")
      .filter((line) => line.trim().length > 1 && !report.message.includes(line.trim()))
      .slice(0, ClientReport.#stackLines);
    return [head, ...(report.hint ? [report.hint] : []), ...frames]
      .map((line, idx) => (idx ? `    ${line.trim()}` : line))
      .join("\n");
  }

  static log(report: ParsedReport) {
    Logger.emit({
      level: "error",
      name: "ClientReport",
      message: ClientReport.describe(report),
      attrs: {
        kind: report.kind,
        href: report.href,
        client: report.client,
        platform: report.platform ?? null,
        target: report.target ?? null,
      },
    });
  }

  static clean(text: string, limit = ClientReport.#fieldLimit) {
    return Logger.stripAnsi(text).replace(ClientReport.#controlChars, "").slice(0, limit);
  }

  static line(text: string, limit = ClientReport.#fieldLimit) {
    return ClientReport.clean(text, limit).replace(ClientReport.#lineBreaks, "\\n");
  }
}
