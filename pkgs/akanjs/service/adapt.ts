import { type Cls, INJECT_META } from "akanjs/base";
import { Logger } from "akanjs/common";
import { type ExtractInjectInfoObject, type InjectBuilder, type InjectInfo, injectionBuilder } from "./injectInfo";

export interface Adaptor {
  readonly logger: Logger;
  onInit(): Promise<void> | void;
  onDestroy(): Promise<void> | void;
}

export type AdaptorCls<Methods = any, InjectMap extends Record<string, InjectInfo> = Record<never, never>> = Cls<
  Methods & ExtractInjectInfoObject<InjectMap> & Adaptor,
  { readonly [INJECT_META]: InjectMap; readonly refName: string }
>;

// eslint-disable-next-line typescript/no-empty-object-type -- `{}` keeps `Adaptor` on a subclass, which an `any` base instance erases.
export function adapt<Name extends string>(name: Name): AdaptorCls<{}>;

export function adapt<Name extends string, Injection extends InjectBuilder<"use" | "env" | "memory" | "plug">>(
  name: Name,
  injectBuilder: Injection,
  // eslint-disable-next-line typescript/no-empty-object-type -- `{}` preserves adaptor method inference for generated class types.
): AdaptorCls<{}, ReturnType<Injection>>;

export function adapt(name: string, injectBuilder?: InjectBuilder) {
  const injectInfoMap = injectBuilder?.(injectionBuilder(name)) ?? {};
  class Adaptor {
    readonly logger = new Logger(name);
    static readonly [INJECT_META] = injectInfoMap;
    static readonly refName = name;
    onInit(): Promise<void> | void {
      //
    }
    onDestroy(): Promise<void> | void {
      //
    }
  }
  return Adaptor;
}

/** @internal */
export function dangerouslyAdapt<Name extends string, Injection extends InjectBuilder>(
  name: Name,
  injectBuilder: Injection,
  // eslint-disable-next-line typescript/no-empty-object-type -- `{}` preserves adaptor method inference for generated class types.
): AdaptorCls<{}, ReturnType<Injection>>;
/** @internal */
export function dangerouslyAdapt(name: string, injectBuilder?: InjectBuilder) {
  return adapt(name, injectBuilder as InjectBuilder<"use" | "env" | "memory" | "plug">);
}
