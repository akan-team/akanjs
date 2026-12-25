import { modelNames } from "./akanNames";

/** @internal */
export const crudVerbs = ["get", "create", "update", "remove"] as const;
/** @internal */
export type CrudVerb = (typeof crudVerbs)[number];

/** @internal */
export type CrudEndpointArg = { type: "param"; name: string; of: "id" } | { type: "body"; name: string; of: "input" };

/** @internal */
export interface CrudEndpointShape {
  key: string;
  verb: CrudVerb;
  type: "query" | "mutation";
  returns: "full" | "light";
  args: readonly CrudEndpointArg[];
}

/** @internal */
export const crudEndpointsOf = (refName: string): CrudEndpointShape[] => {
  const names = modelNames(refName);
  const id = { type: "param", name: names.modelId, of: "id" } as const;
  const data = { type: "body", name: "data", of: "input" } as const;
  return [
    { key: names.model, verb: "get", type: "query", returns: "full", args: [id] },
    { key: names.lightModel, verb: "get", type: "query", returns: "light", args: [id] },
    { key: names.createModel, verb: "create", type: "mutation", returns: "full", args: [data] },
    { key: names.updateModel, verb: "update", type: "mutation", returns: "full", args: [id, data] },
    { key: names.removeModel, verb: "remove", type: "mutation", returns: "full", args: [id] },
  ];
};

/** @internal */
export const slicePageArgs = [
  { name: "skip", refName: "Int" },
  { name: "limit", refName: "Int" },
  { name: "sort", refName: "String" },
] as const;
