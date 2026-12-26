/** @internal */
export type AkanGraphNodeKind =
  | "model"
  | "scalar"
  | "enum"
  | "query"
  | "slice"
  | "endpoint"
  | "guard"
  | "method"
  | "action"
  | "component"
  | "route"
  | "layout"
  | "internal"
  | "adaptor";

/** @internal */
export type AkanGraphEdgeKind = "field" | "guard" | "calls" | "fetches" | "uses" | "wraps" | "plugs" | "binds";

/** @internal */
export type AkanGraphChange = "added" | "removed" | "changed";

/** @internal */
export interface AkanGraphLocation {
  file: string;
  line: number;
  column: number;
}

/** @internal */
export interface AkanGraphField {
  name: string;
  type: string | null;
  array: boolean;
  optional: boolean;
  ref: string | null;
  declaredIn: string;
  at: AkanGraphLocation;
  digest?: string;
  change?: AkanGraphChange;
}

/** @internal */
export interface AkanGraphNode {
  id: string;
  kind: AkanGraphNodeKind;
  name: string;
  label: string;
  owner: string | null;
  module: string | null;
  detail: string[];
  at: AkanGraphLocation | null;
  fields?: AkanGraphField[];
  values?: string[];
  doc?: string;
  digest?: string;
  sources?: string[];
  change?: AkanGraphChange;
}

/** @internal */
export interface AkanGraphEdge {
  from: string;
  to: string;
  kind: AkanGraphEdgeKind;
  label: string | null;
  count: number;
  at: AkanGraphLocation | null;
  change?: Exclude<AkanGraphChange, "changed">;
}

/** @internal */
export interface AkanGraph {
  version: 1;
  nodes: AkanGraphNode[];
  edges: AkanGraphEdge[];
}

/** @internal */
export interface AkanChangedFile {
  file: string;
  change: AkanGraphChange;
}

/** @internal */
export interface AkanChangeMap extends AkanGraph {
  since: string;
  summary: { [change in AkanGraphChange]: number };
  unmapped: AkanChangedFile[];
}
