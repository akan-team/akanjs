import type { Cls } from "akanjs/base";
import type { ConstantOriginKind } from "./constantRegistry";

export interface RefNameOwner {
  key: string;
  label: string;
}

export interface RefNameClaim {
  owner: RefNameOwner;
  refs: Cls[];
}

export interface RefNameEntry {
  kind: ConstantOriginKind;
  key: string;
  claims: Map<string, RefNameClaim>;
}

export class RefNameClaims {
  readonly entries = new Map<string, RefNameEntry>();

  //? One claim per owner, its latest kept and moved last: HMR re-evaluates a module, which re-declares, not clashes.
  claim(kind: ConstantOriginKind, key: string, refs: Cls[], owner: RefNameOwner) {
    const id = `${kind}:${key}`;
    const entry = this.entries.get(id) ?? { kind, key, claims: new Map<string, RefNameClaim>() };
    entry.claims.delete(owner.key);
    entry.claims.set(owner.key, { owner, refs });
    this.entries.set(id, entry);
  }
}
