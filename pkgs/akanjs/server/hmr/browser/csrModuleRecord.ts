import type { CsrModuleRecord } from "./csrDevRuntimeTypes";
import { HotContext } from "./csrHotContext";

export class ModuleRecord implements CsrModuleRecord {
  exports: unknown = {};
  readonly parents = new Set<string>();
  readonly children = new Set<string>();
  readonly hot: HotContext;
  constructor(
    readonly id: string,
    data: Record<string, unknown> | undefined,
  ) {
    this.hot = new HotContext(data);
  }
}
