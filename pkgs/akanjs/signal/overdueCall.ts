import { Logger } from "akanjs/common";
import { OutsideRefusal } from "../common/outsideRefusal";
import { ErrorReporting, type ErrorReportInput } from "./errorReporting";
import { SignalFailure } from "./SignalFailure";

interface OverdueCallOption {
  /** The logger that writes the line. */
  name: string;
  call: string;
  /** The error its caller was given instead. A run that ends in it was let go by it, and did not fail. */
  answer: unknown;
  /** `null` for a failure the error reporter is not told of. */
  reportOf: (status: number) => ErrorReportInput | null;
}

/** A run past its `timeout`: its caller was answered without it, so how it ends is told here or nowhere. */
export class OverdueCall {
  static follow(running: Promise<unknown>, { name, call, answer, reportOf }: OverdueCallOption): void {
    const since = performance.now();
    const when = () => `${Math.round(performance.now() - since)}ms after its timeout`;
    running.then(
      () => Logger.emit({ level: "info", name, message: `${call} ended well, ${when()}` }),
      (error: unknown) => {
        if (error === answer) return;
        const status = SignalFailure.statusOf(error);
        const report = reportOf(status);
        if (report) ErrorReporting.report(error, report);
        const message = OutsideRefusal.messageOf(error).split("\n")[0] ?? "";
        Logger.emit({
          level: report ? "error" : "warn",
          name,
          message: `Error ${call}, ${when()}: ${message}`,
          attrs: { status, ...(report ? SignalFailure.logAttrs(error) : {}) },
        });
      },
    );
  }
}
