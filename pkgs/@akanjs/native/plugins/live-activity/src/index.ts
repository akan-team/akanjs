import { AkanNativeError, definePlugin, type Plugin } from "../../../packages/core/src/index.ts";
import { viewTemplateProblems, type WidgetColor, type WidgetNode } from "../../widget/src/template.ts";

export const ACTIVITY_SLOTS = [
  "lockScreen",
  "compactLeading",
  "compactTrailing",
  "minimal",
  "expandedLeading",
  "expandedTrailing",
  "expandedCenter",
  "expandedBottom",
] as const;
export type ActivitySlot = (typeof ACTIVITY_SLOTS)[number];

/**
 * `lockScreen` is the banner on the lock screen and on a phone without a Dynamic Island; the island draws
 * `compactLeading` and `compactTrailing` beside the camera, `minimal` when another app's activity shares it, and the
 * `expanded*` regions on a long press. A slot left out draws nothing.
 */
export type ActivityTemplate = { lockScreen: WidgetNode } & Partial<
  Record<Exclude<ActivitySlot, "lockScreen">, WidgetNode>
> & {
    background?: WidgetColor;
    /** The island's outline in the compact and minimal views. */
    tint?: WidgetColor;
    url?: string;
  };

/** pending: scheduled, not yet shown; stale: past its staleDate until the next update. */
export type LiveActivityState = "pending" | "active" | "stale" | "ended" | "dismissed";

export interface LiveActivity {
  id: string;
  kind: string;
  state: LiveActivityState;
  data: Record<string, unknown>;
  /** Hex, for `liveactivity` pushes to this activity; only for one started with `push: true`. */
  pushToken?: string;
}

export interface LiveActivityAlert {
  title: string;
  body: string;
}

export interface LiveActivityStatus {
  /** The user allows the app's Live Activities (Settings → the app → Live Activities). */
  enabled: boolean;
  frequentPushes: boolean;
  /** Hex, for a `liveactivity` push that starts an activity while the app is not running. */
  pushToStartToken?: string;
}

export interface LiveActivityNativeApi {
  setTemplate(options: { kind: string; template: unknown }): Promise<void>;
  getStatus(): Promise<LiveActivityStatus>;
  start(options: {
    kind: string;
    data: Record<string, unknown>;
    staleDate?: number;
    relevanceScore?: number;
    push?: boolean;
  }): Promise<{ id: string }>;
  update(options: {
    id: string;
    data: Record<string, unknown>;
    staleDate?: number;
    relevanceScore?: number;
    alert?: LiveActivityAlert;
  }): Promise<void>;
  end(options: {
    id: string;
    data?: Record<string, unknown>;
    dismissal?: "default" | "immediate";
    dismissAt?: number;
  }): Promise<void>;
  list(): Promise<{ activities: LiveActivity[] }>;
}

export interface LiveActivityEvents {
  /** An activity started with `push: true` got its token or a new one: send it to the server again. */
  pushToken: { id: string; kind: string; token: string };
  pushToStartToken: { token: string };
  state: { id: string; kind: string; state: LiveActivityState };
  /** An activity a push started, seen while the app runs. */
  started: LiveActivity;
}

/**
 * Live Activities on the lock screen and the Dynamic Island (iOS; `widgets.liveActivities.kinds` in the app config).
 * The app stores a template per kind once; each activity carries only its data, which the app or a `liveactivity`
 * push replaces. Dates are epoch milliseconds, as in the widget templates.
 *
 * - start answers PERMISSION_DENIED when the user turned the app's Live Activities off, and INVALID_ARGS for a kind
 *   the config does not declare or data over 4 KB, the most an activity's state carries.
 * - update and end answer NOT_FOUND for an activity that is gone. `dismissAt` keeps an ended activity on the lock
 *   screen until then (at most four hours).
 */
export interface LiveActivityApi extends Omit<LiveActivityNativeApi, "setTemplate"> {
  setTemplate(options: { kind: string; template: ActivityTemplate }): Promise<void>;
}

export const ACTIVITY_DATA_BYTES = 4096;

const native = definePlugin<LiveActivityNativeApi, LiveActivityEvents>("live-activity", {
  methods: ["setTemplate", "getStatus", "start", "update", "end", "list"],
  events: ["pushToken", "pushToStartToken", "state", "started"],
});

const invalid = (message: string) => Promise.reject(new AkanNativeError("INVALID_ARGS", message));
type Call = (...args: unknown[]) => Promise<unknown>;

export const activityTemplateProblems = (template: unknown): string[] =>
  viewTemplateProblems(template, {
    slots: ACTIVITY_SLOTS,
    slotsAre: "an activity slot",
    required: ["lockScreen"],
    colors: ["background", "tint"],
    links: ["url"],
  });

const dataProblem = (data: unknown) => {
  const bytes = new TextEncoder().encode(JSON.stringify(data ?? null)).length;
  return bytes > ACTIVITY_DATA_BYTES ? `data is ${bytes} bytes, more than ${ACTIVITY_DATA_BYTES} as JSON` : null;
};

const checked =
  (call: Call, problem: (options: Record<string, unknown> | undefined) => string | null) =>
  (options: Record<string, unknown> | undefined, ...rest: unknown[]) => {
    const found = problem(options);
    return found ? invalid(found) : call(options, ...rest);
  };

export const liveActivity = {
  ...native,
  setTemplate: checked(native.setTemplate as Call, (o) => {
    const problems = activityTemplateProblems(o?.template);
    return problems.length ? problems.join("; ") : null;
  }),
  start: checked(native.start as Call, (o) => dataProblem(o?.data)),
  update: checked(native.update as Call, (o) => dataProblem(o?.data)),
  end: checked(native.end as Call, (o) => (o?.data === undefined ? null : dataProblem(o.data))),
} as unknown as Plugin<LiveActivityApi, LiveActivityEvents>;
