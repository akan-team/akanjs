import type { CsrAcceptCallback, CsrHotContext } from "./csrDevRuntimeTypes";
import { csrModuleIdOf } from "./csrInterop";

export class HotContext implements CsrHotContext {
  selfAccepted = false;
  invalidated = false;
  readonly disposers: ((data: Record<string, unknown>) => void)[] = [];
  readonly acceptedDeps = new Map<string, CsrAcceptCallback>();
  constructor(readonly data: Record<string, unknown> | undefined) {}
  accept(deps?: string | string[], callback: CsrAcceptCallback = () => undefined) {
    if (deps === undefined) {
      this.selfAccepted = true;
      return;
    }
    for (const dep of Array.isArray(deps) ? deps : [deps]) this.acceptedDeps.set(csrModuleIdOf(dep), callback);
  }
  dispose(callback: (data: Record<string, unknown>) => void) {
    this.disposers.push(callback);
  }
  invalidate() {
    this.invalidated = true;
  }
}
