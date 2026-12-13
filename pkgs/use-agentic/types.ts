import type { ReactNode } from "react";
import type { JsonSchema, PublishedTool, ResourceDiff } from "./wire/types";

export * from "./wire/types";

/** `true` asks with a default message, a string is the message, a function decides from the arguments. */
export type ToolConfirm = boolean | string | ((args: Record<string, unknown>) => string | boolean);

/** Re-checked at the moment of execution; a string is the refusal reason the agent reads. */
export type ToolGuard = (args: Record<string, unknown>) => true | string;

/**
 * What a card tool renders while its call waits, and the two ways the user ends that wait. `submit` is the call's
 * result, `cancel` is its refusal; whichever comes first settles the call and takes the card off the screen, so a
 * second call of either does nothing.
 */
export interface ToolCardControl {
  args: Record<string, unknown>;
  submit: (value: unknown) => void;
  cancel: (reason?: string) => void;
}

/**
 * Called, not mounted — the host invokes it inside its own render, so the returned tree keeps no state of its
 * own between renders. Put anything stateful in a component the function returns.
 */
export type ToolCard = (control: ToolCardControl) => ReactNode;

interface ToolEntryBase {
  name: string;
  description?: string;
  parameters?: JsonSchema;
  /**
   * Whether a call has to be waited out before its effect on the screen is reported. `false` is a read that
   * returns what is already there; the default waits, because a write may still be landing when `run` resolves.
   */
  settle?: boolean;
  confirm?: ToolConfirm;
  /** `"source"` returns text the user did not write, so the next change asks first; `"exempt"` never needs that ask. */
  taint?: "source" | "exempt";
  guard?: ToolGuard;
  /** What a person reads for the action in the host's own UI, a command palette; never sent to the model. */
  label?: () => string | undefined;
}

export interface ToolActionEntry extends ToolEntryBase {
  run: (args: Record<string, unknown>) => unknown;
  card?: never;
}

/**
 * A call the **user** answers rather than the screen: the host parks the call, renders `card`, and what the card
 * submits is what the model reads back. `confirm` is not read for one — the card in front of the user is already
 * the asking, and a gate before it would ask them twice for one thing.
 */
export interface ToolCardEntry extends ToolEntryBase {
  card: ToolCard;
  run?: never;
}

export type ToolEntry = ToolActionEntry | ToolCardEntry;

/**
 * That a call is happening, for a host drawing it on the screen rather than in a transcript.
 *
 * Emitted around the execution alone — after the approval card settled, and never for a call a guard or an
 * approval refused before it ran, so a host may treat `start` as "this is being done to the page right now".
 */
export interface ToolActivity {
  callId: string;
  name: string;
  args: Record<string, unknown>;
  phase: "start" | "end";
  error?: string;
}

/** One call an agent made through the surface, in the order it made them. */
export interface AgentCall {
  name: string;
  args: Record<string, unknown>;
  at: Date;
  error?: string;
}

export interface ResourceEntry {
  name: string;
  description?: string;
  /** `false` keeps it out of post-call diff reports — for values that change on their own every second. */
  report?: boolean;
  read: () => unknown;
}

export interface ScopeEntry {
  id: string;
  label?: string;
  kind?: string;
}

/**
 * A bulk contributor of entries whose names are already full — how a host store joins the surface. `view` is the
 * scope path a zone session reads through; a source that ignores it contributes the same entries to every view.
 */
export interface SurfaceSource {
  tools?: (view?: string[]) => ToolEntry[];
  resources?: (view?: string[]) => ResourceEntry[];
  subscribe?: (listener: () => void) => () => void;
}

/**
 * The reading half of a surface — what a session consumes. `AgenticSurface` is one; `surface.view(path)` answers a
 * zone-scoped one over the same registry, so zones are views of the screen, never walls between its parts.
 */
export interface SurfaceView {
  snapshot(): SurfaceSnapshot;
  tool(name: string): ToolEntry | null;
  call(name: string, args?: Record<string, unknown>): Promise<unknown>;
  read(name: string): unknown;
  diffSince(before: SurfaceSnapshot): ResourceDiff[];
  subscribe(listener: () => void): () => void;
}

export interface PublishedResource {
  name: string;
  description?: string;
  value?: unknown;
  error?: string;
}

export interface PublishedScope {
  path: string;
  label?: string;
  kind?: string;
}

export interface SurfaceSnapshot {
  tools: PublishedTool[];
  resources: PublishedResource[];
  scopes: PublishedScope[];
  /** Standing guidance texts, in registration order. Folded into the turn's instructions, not into context. */
  guides: string[];
}
