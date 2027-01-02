import { modelNames } from "./akanNames";
import { crudEndpointsOf, type CrudVerb } from "./crudEndpoints";

/** `"agent"` lists it to the in-process agent (`AgentToolsRole`, `agentService.loop`) and keeps it off `/mcp`. */
export type McpShelf = boolean | "agent";

/** @internal */
export const narrowestMcpShelf = (shelves: readonly McpShelf[]): McpShelf =>
  shelves.includes(false) ? false : shelves.includes("agent") ? "agent" : true;

// Shared by the server's MCP catalogue and the browser API explorer, so the two cannot disagree.
/** @internal */
export interface McpExposureEndpoint {
  type: string;
  returns: { refName: string };
  args: { name: string; refName: string; type: string; arrDepth?: number; nullable?: boolean }[];
  guards?: string[];
  fileUpload?: boolean | "each";
  mcp?: McpShelf;
  /** `false` when a guard declares `static agents = false`: no model may ever pass, whatever else the guards say. */
  agents?: boolean;
  destructive?: boolean;
}

/** @internal */
export interface McpExposureOption {
  refName: string;
  key: string;
  /** The read-only deployment valve: server configuration the browser explorer cannot know. */
  readOnly?: boolean;
  /** MCP Apps: judges what a rendered view may call, which lifts the two refusals that only curate a model's shelf. */
  view?: boolean;
  /** The in-process agent catalogue, which also lists an endpoint declared `mcp: "agent"`. */
  agent?: boolean;
}

/** @internal `Any` publishes as the empty schema, which tells a model nothing, so it is left out. */
export const isMcpDescribableArg = (arg: { refName: string }) => arg.refName !== "Any";

/** @internal */
export const mcpBaseVerbOf = (refName: string, key: string): CrudVerb | null =>
  crudEndpointsOf(refName).find((endpoint) => endpoint.key === key)?.verb ?? null;

/** @internal Hints never stand in for a guard; `openWorldHint` is false: every endpoint reaches this app's own database. */
export const mcpHintsOf = (key: string, endpoint: { type: string; destructive?: boolean }) => {
  const readOnly = endpoint.type === "query";
  const destructive =
    !readOnly &&
    (endpoint.destructive ?? /^(remove|delete|purge|destroy|erase|wipe|drop|cancel|bulkRemove|bulkDelete)/.test(key));
  return {
    readOnlyHint: readOnly,
    destructiveHint: destructive,
    idempotentHint: readOnly || /^(set|update)/.test(key),
    openWorldHint: false,
  };
};

/** @internal */
export const mcpRefusalOf = (
  endpoint: McpExposureEndpoint,
  { refName, key, readOnly, view, agent }: McpExposureOption,
): string | null => {
  if (endpoint.mcp === false && !view)
    return "it declares `mcp: false`, so it is deliberately off the agent shelf. HTTP still serves it.";
  if (endpoint.mcp === "agent" && !agent && !view)
    return 'it declares `mcp: "agent"`, so only the in-process agent lists it, never `/mcp`. HTTP still serves it.';
  // Refused outright: hiding it per caller at listing time would still leave it in the document.
  if (endpoint.agents === false)
    return `its guards (${(endpoint.guards ?? []).join(", ")}) admit no agent — an act reserved for a person, so it is off the agent shelf. HTTP still serves it.`;
  if (!endpoint.guards?.length)
    return "it declares no guards, and exposure follows them — write `guards: [Public]` if anonymous access is the intent.";
  if (key === modelNames(refName).lightModel && !view)
    return `it reads the same document as \`${refName}\` in a smaller shape — call \`${refName}\` instead.`;
  if (endpoint.type === "pubsub" || endpoint.type === "message")
    return `\`${endpoint.type}\` rides the websocket, and its internal arguments read a socket an MCP request does not have.`;
  if (readOnly && endpoint.type !== "query")
    return "this deployment is read-only, which drops every endpoint that is not a query.";
  if (endpoint.returns.refName === "Any" || endpoint.returns.refName === "Upload")
    return `a return typed \`${endpoint.returns.refName}\` cannot be described to a model.`;
  if (endpoint.returns.refName === "Binary" || endpoint.returns.refName === "ByteStream")
    return `a return typed \`${endpoint.returns.refName}\` is raw bytes, which cost a model its window and tell it nothing.`;
  if (endpoint.fileUpload || endpoint.args.some((arg) => arg.refName === "Upload"))
    return "a file upload has no MCP representation.";
  if (endpoint.type === "mutation" && !endpoint.guards.some((name) => name !== "Public"))
    return "a mutation needs a real guard — `[Public]` is having none, spelled out.";
  const opaque = endpoint.args.find((arg) => !isMcpDescribableArg(arg) && arg.type !== "search" && !arg.nullable);
  if (opaque)
    return `its required argument \`${opaque.name}\` is typed \`Any\`, which is left out of the published schema — expose a named filter slice instead.`;
  return null;
};
