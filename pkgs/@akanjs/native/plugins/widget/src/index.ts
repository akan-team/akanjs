import { AkanNativeError, definePlugin, type Plugin } from "../../../packages/core/src/index.ts";
import { WIDGET_LIMITS, type WidgetFamily, type WidgetTemplate, widgetTemplateProblems } from "./template.ts";

export * from "./template.ts";

/**
 * A tap on a button node (`kind` the widget's) or a control (`kind` the control's id; `action` "press" or "toggle",
 * `on` the toggle's new state). Taps while no page listened are kept and arrive once one does.
 */
export interface WidgetAction {
  kind: string;
  action: string;
  /** Epoch milliseconds of the tap. */
  at: number;
  on?: boolean;
}

export interface WidgetEvents {
  action: WidgetAction;
}

export interface InstalledWidget {
  kind: string;
  family: WidgetFamily;
}

/**
 * The wire spec the generated Swift implements. The template travels as JSON the extension decodes, so the spec
 * leaves it untyped and `widget` below checks it against WidgetTemplate first.
 */
export interface WidgetNativeApi {
  setTemplate(options: { kind: string; template: unknown }): Promise<void>;
  setData(options: { kind: string; data: Record<string, unknown> }): Promise<void>;
  reload(options: { kind?: string }): Promise<void>;
  getInstalled(): Promise<{ widgets: InstalledWidget[] }>;
  requestPin(options: { kind: string }): Promise<{ requested: boolean }>;
  setControl(options: { id: string; on: boolean }): Promise<void>;
}

/**
 * Home screen and lock screen widgets drawn from a view tree (iOS; `widgets.kinds` in the app config declares the
 * kinds). The app stores a template and a data object per kind; the widget extension draws them, without the page.
 *
 * - setTemplate / setData replace what the kind has and redraw its widgets. A template is checked here first:
 *   INVALID_ARGS names the field. Text fills `{{path}}` from the data, and numbers and dates (epoch milliseconds)
 *   name a data path, so a change of state is a setData call.
 * - A kind the config does not declare is INVALID_ARGS. The web and the desktop answer UNSUPPORTED.
 * - getInstalled lists the widgets the user placed, by kind and size.
 * - requestPin asks the Android launcher to place a widget of the kind; `requested` is false where the launcher
 *   cannot. iOS has no such request (UNSUPPORTED, `isSupported` false): the user adds widgets from the gallery.
 * - Android draws the same tree with RemoteViews; a symbol node draws nothing there.
 * - setControl sets a Control Center toggle (`widgets.controls`, iOS 18) the user also flips; Android has none
 *   (UNSUPPORTED, `isSupported` false).
 */
export interface WidgetApi {
  setTemplate(options: { kind: string; template: WidgetTemplate }): Promise<void>;
  setData(options: { kind: string; data: Record<string, unknown> }): Promise<void>;
  reload(options?: { kind?: string }): Promise<void>;
  getInstalled(): Promise<{ widgets: InstalledWidget[] }>;
  requestPin(options: { kind: string }): Promise<{ requested: boolean }>;
  setControl(options: { id: string; on: boolean }): Promise<void>;
}

const native = definePlugin<WidgetNativeApi, WidgetEvents>("widget", {
  methods: ["setTemplate", "setData", "reload", "getInstalled", "requestPin", "setControl"],
  events: ["action"],
});

const invalid = (message: string) => Promise.reject(new AkanNativeError("INVALID_ARGS", message));

export const widget = {
  ...native,
  setTemplate: (options: { kind: string; template: WidgetTemplate }, ...rest: unknown[]) => {
    const problems = widgetTemplateProblems(options?.template);
    if (problems.length) return invalid(problems.join("; "));
    return (native.setTemplate as (...a: unknown[]) => Promise<void>)(options, ...rest);
  },
  setData: (options: { kind: string; data: Record<string, unknown> }, ...rest: unknown[]) => {
    const bytes = new TextEncoder().encode(JSON.stringify(options?.data ?? null)).length;
    if (bytes > WIDGET_LIMITS.bytes) return invalid(`data is ${bytes} bytes, more than ${WIDGET_LIMITS.bytes} as JSON`);
    return (native.setData as (...a: unknown[]) => Promise<void>)(options, ...rest);
  },
  reload: (options: { kind?: string } = {}, ...rest: unknown[]) =>
    (native.reload as (...a: unknown[]) => Promise<void>)(options, ...rest),
} as unknown as Plugin<WidgetApi, WidgetEvents>;
