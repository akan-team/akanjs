import type { LiveObject } from "./StandInCluster";

export interface OwnedFields {
  [field: `f:${string}`]: OwnedFields;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

//? What the API server does with an apply: it removes what this manager applied before and leaves out now, and keeps what
//? nobody applied, its own defaults among them. A list counts as one value here.
export class ServerSideApply {
  static readonly contentType = "application/apply-patch+yaml";

  static apply(live: LiveObject | undefined, { apiVersion, kind, ...config }: LiveObject, manager: string): LiveObject {
    const owned = live?.metadata.managedFields?.find((entry) => entry.manager === manager)?.fieldsV1 ?? {};
    const merged = ServerSideApply.#merge(live ?? {}, config);
    ServerSideApply.#prune(merged, owned, config);
    const { metadata, ...rest } = merged as unknown as LiveObject;
    const { name: _, namespace: __, ...ownedMetadata } = config.metadata;
    const fieldsV1 = ServerSideApply.#fieldsOf({ ...config, metadata: ownedMetadata });
    return {
      apiVersion,
      kind,
      ...rest,
      metadata: { ...metadata, managedFields: [{ manager, operation: "Apply", fieldsV1 }] },
    };
  }

  static #merge(live: unknown, config: unknown): Record<string, unknown> {
    const merged = isRecord(live) ? { ...live } : {};
    for (const [key, value] of Object.entries(config as Record<string, unknown>)) {
      if (isRecord(value)) merged[key] = ServerSideApply.#merge(merged[key], value);
      else if (value !== null || !(key in merged)) merged[key] = value;
    }
    return merged;
  }

  static #prune(merged: Record<string, unknown>, owned: OwnedFields, config: unknown): void {
    for (const [field, children] of Object.entries(owned)) {
      const key = field.slice(2);
      const applied = isRecord(config) ? config[key] : undefined;
      const value = merged[key];
      if (isRecord(value) && Object.keys(children).length > 0) {
        ServerSideApply.#prune(value, children, applied);
        if (Object.keys(value).length === 0 && applied === undefined) delete merged[key];
      } else if (applied === undefined) delete merged[key];
    }
  }

  static #fieldsOf(value: unknown): OwnedFields {
    if (!isRecord(value)) return {};
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [`f:${key}`, ServerSideApply.#fieldsOf(child)]),
    );
  }
}
