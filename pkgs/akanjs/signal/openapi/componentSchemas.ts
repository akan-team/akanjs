import { type JsonSchema, JsonSchemaBuilder } from "../schema";

const refPrefix = "#/components/schemas/";

/**
 * The models a document's requests and answers name. A request takes a relation's id and every field the server reads;
 * an answer carries the related record and never names a `hidden` or `secret` field. A model whose two shapes differ is
 * published twice, the request's under `<Name>Request`.
 */
export class ComponentSchemas {
  readonly schema = new JsonSchemaBuilder({ refPrefix });
  readonly #request = this.schema.allModelSchemas({ writable: true, relations: "id" });
  readonly #response = this.schema.allModelSchemas({ readable: "http" });
  readonly #requestSeeds: unknown[] = [];
  readonly #responseSeeds: unknown[] = [];

  request<Seed>(seed: Seed): Seed {
    this.#requestSeeds.push(seed);
    return seed;
  }

  response<Seed>(seed: Seed): Seed {
    this.#responseSeeds.push(seed);
    return seed;
  }

  /** Call once every operation is described: a request's reference to a model published twice is renamed in place. */
  settle(): Record<string, JsonSchema> {
    const request = this.schema.referencedSchemas(this.#requestSeeds, this.#request);
    const response = this.schema.referencedSchemas(this.#responseSeeds, this.#response);
    const names = this.#requestNames(request, response);
    for (const seed of [...this.#requestSeeds, ...Object.values(request)]) ComponentSchemas.#rename(seed, names);
    const renamed = Object.entries(request).map(([name, model]) => [names.get(name) ?? name, model] as const);
    return Object.fromEntries([...renamed, ...Object.entries(response)].sort(([a], [b]) => a.localeCompare(b)));
  }

  #requestNames(request: Record<string, JsonSchema>, response: Record<string, JsonSchema>) {
    const shared = Object.keys(request).filter((name) => name in response);
    const split = new Set(shared.filter((name) => JSON.stringify(request[name]) !== JSON.stringify(response[name])));
    //? A model that is the same on both sides still needs its own request copy once a model it refers to has one.
    for (let size = -1; size !== split.size;) {
      size = split.size;
      for (const name of shared)
        if ([...this.schema.collectRefNames(request[name])].some((ref) => split.has(ref))) split.add(name);
    }
    const names = new Map<string, string>();
    for (const name of split) {
      let own = `${name}Request`;
      while (own in this.#request) own += "Body";
      names.set(name, own);
    }
    return names;
  }

  static #rename(value: unknown, names: ReadonlyMap<string, string>) {
    if (!value || typeof value !== "object") return;
    const record = value as Record<string, unknown>;
    if (typeof record.$ref === "string") {
      const own = names.get(record.$ref.slice(refPrefix.length));
      if (own) record.$ref = `${refPrefix}${own}`;
    }
    for (const item of Object.values(record)) ComponentSchemas.#rename(item, names);
  }
}
