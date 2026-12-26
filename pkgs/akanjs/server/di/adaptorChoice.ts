import { type AdaptorCls, InjectError } from "akanjs/service";
import {
  collectPredefinedDependencies,
  getPredefinedAdaptor,
  type PredefinedAdaptor,
  predefinedAdaptorRole,
  resolveDatabaseMode,
} from "./predefinedAdaptor";
import { assertUniqueRegistrations, type Registration } from "./utils";

interface AdaptorClaim {
  adaptor: AdaptorCls;
  owner: string;
}

export class AdaptorChoice {
  readonly mode = resolveDatabaseMode();
  readonly #adaptors: Map<string, AdaptorCls>;
  readonly #overrides: Partial<PredefinedAdaptor> = {};
  readonly #claims: AdaptorClaim[] = [];
  #roles: PredefinedAdaptor | null = null;
  #made: Promise<void> | null = null;

  constructor(adaptors: Map<string, AdaptorCls>) {
    this.#adaptors = adaptors;
  }

  get roles() {
    if (!this.#roles) throw new InjectError("notInitialized", "The predefined adaptors are chosen as a server starts.");
    return this.#roles;
  }

  override(role: AdaptorCls, adaptor: AdaptorCls) {
    const known = Object.entries(predefinedAdaptorRole).find(([, roleCls]) => roleCls === role)?.[0];
    if (known) (this.#overrides as Record<string, AdaptorCls>)[known] = adaptor;
    return known !== undefined;
  }

  claim(adaptor: AdaptorCls, owner: string) {
    this.#adaptors.set(adaptor.refName, adaptor);
    this.#claims.push({ adaptor, owner });
  }

  assertUnique() {
    AdaptorChoice.#assertUnique(this.#claims);
  }

  //? Not in the constructor, which cannot wait: only the `cluster` mode loads the Postgres code.
  async make() {
    await (this.#made ??= this.#choose());
  }

  async #choose() {
    const roles = { ...(await getPredefinedAdaptor(this.mode)), ...this.#overrides };
    const dependencies = collectPredefinedDependencies(roles);
    AdaptorChoice.#assertUnique([
      ...Object.entries(roles).map(([role, adaptor]) => ({ adaptor, owner: `predefined adaptor "${role}"` })),
      ...dependencies.map((adaptor) => ({ adaptor, owner: "a predefined adaptor's dependency" })),
      ...this.#claims,
    ]);
    for (const adaptor of dependencies) this.#adaptors.set(adaptor.refName, adaptor);
    this.#roles = roles;
  }

  static #assertUnique(claims: AdaptorClaim[]) {
    const claimed = new Map<string, AdaptorCls>();
    const registrations: Registration[] = [];
    for (const { adaptor, owner } of claims) {
      const known = claimed.get(adaptor.refName);
      if (known === adaptor) continue;
      if (!known) claimed.set(adaptor.refName, adaptor);
      registrations.push({ key: adaptor.refName, owner });
    }
    assertUniqueRegistrations("adaptor", registrations);
  }
}
