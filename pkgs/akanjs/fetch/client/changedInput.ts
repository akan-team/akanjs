import type { FetchPolicy } from "akanjs/common";
import { type ConstantCls, ConstantRegistry, serializeCarried } from "akanjs/constant";
import type { SerializedArg, SerializedEndpoint } from "akanjs/signal";
import { changedFieldsKey, namesOfChanged } from "../../common/changedFields";

type Fields = Record<string, unknown>;

/** The model input of a call that names the fields it changed, and how each way to a server carries the names. */
export class ChangedInput {
  static of({ args }: SerializedEndpoint, option: FetchPolicy | undefined) {
    const arg = option?.changed && args.find(({ type, modelType }) => type === "body" && modelType === "input");
    return arg && option.changed ? new ChangedInput(arg, option.changed) : null;
  }

  readonly #name: string;
  readonly #inputRef: ConstantCls;
  readonly #changed: NonNullable<FetchPolicy["changed"]>;

  private constructor({ name, refName }: SerializedArg, changed: NonNullable<FetchPolicy["changed"]>) {
    this.#name = name;
    this.#inputRef = ConstantRegistry.getModelRef(refName, "input") as ConstantCls;
    this.#changed = changed;
  }

  serialize(name: string, value: unknown): unknown {
    return name === this.#name && value ? serializeCarried(this.#inputRef, value as Fields) : undefined;
  }

  /** Whole, with the names beside it: a server that knows no names takes the input as it always did. */
  named(body: Fields): Fields {
    return { ...body, [changedFieldsKey]: this.#wire() };
  }

  /** Only the changed fields: a host relays declared arguments alone, to the very server that rendered the view. */
  narrowed(argMap: Map<string, unknown>) {
    const data = argMap.get(this.#name) as Fields;
    const names = namesOfChanged(this.#changed).filter((field) => field in data);
    return new Map(argMap).set(this.#name, Object.fromEntries(names.map((field) => [field, data[field]])));
  }

  #wire() {
    if (Array.isArray(this.#changed)) return this.#changed as string[];
    return Object.fromEntries(
      Object.entries(this.#changed).map(([field, value]) => [field, this.#readValueOf(field, value) ?? null]),
    );
  }

  #readValueOf(field: string, value: unknown) {
    try {
      return serializeCarried(this.#inputRef, { [field]: value })[field];
    } catch {
      //? A form may open on a value its model no longer takes, and the save is what mends it.
      return null;
    }
  }
}
