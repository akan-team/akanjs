import { Console } from "node:console";
import { Logger } from "akanjs/common";

/** Leaves stdout to what a program reads: what is logged goes to stderr until the returned function is called. */
export const logToStderr = () => {
  const { consoleOutput } = Logger;
  const { console } = globalThis;
  Logger.consoleOutput = false;
  const removeSink = Logger.addSink((entry) => void process.stderr.write(entry.message), { minLevel: Logger.level });
  //? An akan.config.ts runs in this process, and its `console.log` writes past the Logger.
  globalThis.console = new Console({ stdout: process.stderr, stderr: process.stderr }) as typeof globalThis.console;
  return () => {
    removeSink();
    Logger.consoleOutput = consoleOutput;
    globalThis.console = console;
  };
};
