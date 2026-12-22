import type { LogAttrs, LoggerSinkEntry, LogLevel, LogRecord } from "./Logger";

const consoleMethodMap = {
  trace: "debug",
  verbose: "debug",
  debug: "debug",
  info: "info",
  warn: "warn",
  error: "error",
} as const satisfies { [key in LogLevel]: "debug" | "info" | "warn" | "error" };

export const formatLogAttrs = (attrs: LogAttrs): string =>
  Object.entries(attrs)
    .map(
      ([key, value]) =>
        `${key}=${typeof value === "string" && /\s/.test(value) ? JSON.stringify(value) : String(value)}`,
    )
    .join(" ");

/** Where a line lands: the process's stdout or stderr, a browser's console, or a native shell's terminal. */
export class LogConsole {
  //? A gateway shows a child's stderr only on request (it is mostly runtime noise), so a child it spawned writes its
  //? own error lines to the stdout it always shows; a sink still sees them as stderr.
  static readonly #stderrHidden = typeof process !== "undefined" && process.env?.AKAN_CHILD_STDERR_HIDDEN === "1";

  static write(entry: LoggerSinkEntry) {
    if (typeof window === "undefined")
      (process[LogConsole.#streamOf(entry.stream)] as unknown as NodeJS.WriteStream | undefined)?.write(entry.message);
    else LogConsole.#writeBrowser(entry.record, entry.message);
  }
  static writeRaw(msg: string, stream: "stdout" | "stderr", method?: "console" | "process") {
    if (typeof window === "undefined" && method !== "console" && (process as unknown as NodeJS.Process | undefined))
      process[LogConsole.#streamOf(stream)].write(msg);
    //? In a native shell a raw line (the banner) lands in a terminal, not devtools: at debug it stays out of the way.
    else console[stream === "stderr" ? "error" : LogConsole.#inNativeShell() ? "debug" : "log"](msg.trim());
  }
  static #streamOf(stream: "stdout" | "stderr") {
    return stream === "stderr" && LogConsole.#stderrHidden ? "stdout" : stream;
  }
  //? A native shell hands the page's console to a terminal that stamps each line itself: there a record is
  //? `[Name] message` at its own level, where a browser's devtools show the whole rendered line at it.
  static #writeBrowser(record: LogRecord, rendered: string) {
    const level = record.level ?? "info";
    const context = record.context ? `[${record.context}] ` : "";
    const attrs = record.attrs ? ` ${formatLogAttrs(record.attrs)}` : "";
    const text = LogConsole.#inNativeShell()
      ? `[${record.name}] ${context}${record.message}${attrs}`
      : rendered.replace(/\n+$/, "");
    console[consoleMethodMap[level]](text);
  }
  static #inNativeShell() {
    const platform = (globalThis as { __AKAN_NATIVE__?: { platform?: string } }).__AKAN_NATIVE__?.platform;
    return platform !== undefined && platform !== "web";
  }
}
