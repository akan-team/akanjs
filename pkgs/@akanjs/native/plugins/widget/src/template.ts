// The view tree native/ios/Widgets/AkanWidgetNode.swift renders. Field names and values match it one to one.

export type WidgetFamily = "small" | "medium" | "large" | "circular" | "rectangular" | "inline";

export const WIDGET_FAMILIES: readonly WidgetFamily[] = [
  "small",
  "medium",
  "large",
  "circular",
  "rectangular",
  "inline",
];

export type WidgetColor =
  | "primary"
  | "secondary"
  | "tertiary"
  | "accent"
  | "success"
  | "warning"
  | "danger"
  | "background"
  | `#${string}`;

export type WidgetFont =
  | "largeTitle"
  | "title"
  | "title2"
  | "title3"
  | "headline"
  | "subheadline"
  | "body"
  | "callout"
  | "footnote"
  | "caption"
  | "caption2";

export type WidgetWeight = "light" | "regular" | "medium" | "semibold" | "bold" | "heavy";

export type WidgetAlign =
  | "leading"
  | "center"
  | "trailing"
  | "top"
  | "bottom"
  | "topLeading"
  | "topTrailing"
  | "bottomLeading"
  | "bottomTrailing";

/** A number, or the dot path of one in the kind's data (`"order.progress"`). */
export type WidgetNumber = number | string;

export interface WidgetStyle {
  font?: WidgetFont;
  weight?: WidgetWeight;
  design?: "default" | "rounded" | "monospaced" | "serif";
  color?: WidgetColor;
  align?: WidgetAlign;
  padding?: number;
  opacity?: number;
  lineLimit?: number;
  frame?: { width?: number; height?: number; maxWidth?: number | "infinity"; maxHeight?: number | "infinity" };
  /** Draw the node only when this data path holds a truthy value. */
  when?: string;
  /** Opens this link (`{{path}}` filled from the data) when the node is tapped; medium and large widgets only. */
  url?: string;
}

export type WidgetNode =
  | (WidgetStyle & { type: "vstack" | "hstack" | "zstack"; spacing?: number; children: WidgetNode[] })
  | { type: "spacer"; minLength?: number; when?: string }
  | (WidgetStyle & { type: "text"; text: string })
  | (WidgetStyle & { type: "symbol"; name: string })
  | (WidgetStyle & { type: "image"; name: string })
  | (WidgetStyle & { type: "progress"; value: WidgetNumber; total?: WidgetNumber })
  | (WidgetStyle & {
      type: "gauge";
      value: WidgetNumber;
      total?: WidgetNumber;
      label?: string;
      style?: "circular" | "circularCapacity" | "linear";
    })
  | (WidgetStyle & { type: "timer"; date: WidgetNumber })
  | (WidgetStyle & { type: "date"; date: WidgetNumber; style?: "time" | "date" | "relative" | "offset" })
  | (WidgetStyle & {
      type: "button";
      /** Arrives as the widget plugin's `action` event, the app running or not. */
      action: string;
      children: WidgetNode[];
      spacing?: number;
      /** A boolean data path the tap flips at once, before the app hears of it. */
      toggle?: string;
    });

/** `default` draws every size the kind supports unless a size has its own tree. */
export type WidgetTemplate = { default: WidgetNode } & Partial<Record<WidgetFamily, WidgetNode>> & {
    background?: WidgetColor;
    /** Opens this link when the widget is tapped (the only tap target of a small or lock screen widget). */
    url?: string;
  };

export const WIDGET_LIMITS = { bytes: 64 * 1024, nodes: 400, depth: 24 } as const;

const STYLE_KEYS = [
  "font",
  "weight",
  "design",
  "color",
  "align",
  "padding",
  "opacity",
  "lineLimit",
  "frame",
  "when",
  "url",
];

const NODE_KEYS: Record<WidgetNode["type"], string[]> = {
  vstack: ["spacing", "children"],
  hstack: ["spacing", "children"],
  zstack: ["spacing", "children"],
  spacer: ["minLength"],
  text: ["text"],
  symbol: ["name"],
  image: ["name"],
  progress: ["value", "total"],
  gauge: ["value", "total", "label", "style"],
  timer: ["date"],
  date: ["date", "style"],
  button: ["action", "children", "spacing", "toggle"],
};

const ENUMS: Record<string, readonly string[]> = {
  font: [
    "largeTitle",
    "title",
    "title2",
    "title3",
    "headline",
    "subheadline",
    "body",
    "callout",
    "footnote",
    "caption",
    "caption2",
  ],
  weight: ["light", "regular", "medium", "semibold", "bold", "heavy"],
  design: ["default", "rounded", "monospaced", "serif"],
  align: [
    "leading",
    "center",
    "trailing",
    "top",
    "bottom",
    "topLeading",
    "topTrailing",
    "bottomLeading",
    "bottomTrailing",
  ],
};

const COLORS = ["primary", "secondary", "tertiary", "accent", "success", "warning", "danger", "background"];
const NODE_STYLES: Partial<Record<WidgetNode["type"], readonly string[]>> = {
  gauge: ["circular", "circularCapacity", "linear"],
  date: ["time", "date", "relative", "offset"],
};

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const isColor = (v: unknown) =>
  typeof v === "string" && (COLORS.includes(v) || /^#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(v));
export const isNumberOrPath = (v: unknown) =>
  (typeof v === "number" && Number.isFinite(v)) || (typeof v === "string" && !!v);

export interface ViewTemplateShape {
  /** The keys holding a node tree, and what a misspelled key is told it is not. */
  slots: readonly string[];
  slotsAre: string;
  required: readonly string[];
  colors: readonly string[];
  links: readonly string[];
  sections?: Record<string, (value: unknown, path: string) => string[]>;
}

const WIDGET_SHAPE: ViewTemplateShape = {
  slots: ["default", ...WIDGET_FAMILIES],
  slotsAre: "a widget size",
  required: ["default"],
  colors: ["background"],
  links: ["url"],
};

export function viewTemplateProblems(template: unknown, shape: ViewTemplateShape): string[] {
  if (!isObject(template))
    return [`template must be an object with ${shape.required.map((k) => `a ${k} node`).join(" and ")}`];
  const problems: string[] = [];
  const bytes = new TextEncoder().encode(JSON.stringify(template)).length;
  if (bytes > WIDGET_LIMITS.bytes)
    problems.push(`template is ${bytes} bytes, more than ${WIDGET_LIMITS.bytes} as JSON`);
  const count = { nodes: 0 };
  for (const key of Object.keys(template)) {
    if (shape.colors.includes(key)) {
      if (!isColor(template[key])) problems.push(`template.${key}: ${colorHint(template[key])}`);
    } else if (shape.links.includes(key)) {
      if (typeof template[key] !== "string") problems.push(`template.${key} must be a string`);
    } else if (shape.sections?.[key]) {
      problems.push(...shape.sections[key](template[key], `template.${key}`));
    } else if (shape.slots.includes(key)) {
      nodeProblems(template[key], `template.${key}`, 1, count, problems);
    } else problems.push(`template.${key} is not ${shape.slotsAre} (${shape.slots.join(", ")})`);
  }
  for (const key of shape.required) if (!(key in template)) problems.push(`template.${key} is required`);
  if (count.nodes > WIDGET_LIMITS.nodes)
    problems.push(`template has ${count.nodes} nodes, more than ${WIDGET_LIMITS.nodes}`);
  return problems;
}

export const widgetTemplateProblems = (template: unknown): string[] => viewTemplateProblems(template, WIDGET_SHAPE);

const colorHint = (v: unknown) =>
  `${JSON.stringify(v)} is not a color (${COLORS.join(", ")} or "#rrggbb" / "#rrggbbaa")`;

function nodeProblems(node: unknown, path: string, depth: number, count: { nodes: number }, problems: string[]): void {
  count.nodes += 1;
  if (depth > WIDGET_LIMITS.depth) return void problems.push(`${path}: nested deeper than ${WIDGET_LIMITS.depth}`);
  if (!isObject(node)) return void problems.push(`${path} must be a node object`);
  const type = node.type as WidgetNode["type"];
  const own = NODE_KEYS[type];
  if (!own)
    return void problems.push(
      `${path}.type: ${JSON.stringify(node.type)} is not a node type (${Object.keys(NODE_KEYS).join(", ")})`,
    );
  const allowed = new Set(["type", ...own, ...(type === "spacer" ? ["when"] : STYLE_KEYS)]);
  for (const [key, value] of Object.entries(node)) {
    const at = `${path}.${key}`;
    if (!allowed.has(key)) problems.push(`${at} is not a field of a ${type} node`);
    else if (ENUMS[key] && !ENUMS[key].includes(value as string))
      problems.push(`${at} must be one of ${ENUMS[key].join(", ")}`);
    else if (key === "color" && !isColor(value)) problems.push(`${at}: ${colorHint(value)}`);
    else if (["padding", "opacity", "spacing", "minLength"].includes(key) && typeof value !== "number")
      problems.push(`${at} must be a number`);
    else if (key === "lineLimit" && !Number.isInteger(value)) problems.push(`${at} must be a whole number`);
    else if (["value", "total", "date"].includes(key) && !isNumberOrPath(value))
      problems.push(`${at} must be a number or a data path`);
    else if (["text", "name", "label", "when", "url", "action", "toggle"].includes(key) && typeof value !== "string")
      problems.push(`${at} must be a string`);
    else if (key === "style" && !NODE_STYLES[type]?.includes(value as string))
      problems.push(`${at} must be one of ${NODE_STYLES[type]?.join(", ")}`);
    else if (key === "frame") frameProblems(value, at, problems);
  }
  for (const key of own)
    if (!["spacing", "minLength", "total", "label", "style", "toggle"].includes(key) && !(key in node))
      problems.push(`${path}.${key} is required in a ${type} node`);
  if (Array.isArray(node.children))
    for (const [i, child] of node.children.entries())
      nodeProblems(child, `${path}.children[${i}]`, depth + 1, count, problems);
  else if ("children" in node) problems.push(`${path}.children must be an array of nodes`);
}

function frameProblems(frame: unknown, path: string, problems: string[]): void {
  if (!isObject(frame)) return void problems.push(`${path} must be an object`);
  for (const [key, value] of Object.entries(frame)) {
    const ok =
      key === "width" || key === "height"
        ? typeof value === "number"
        : key === "maxWidth" || key === "maxHeight"
          ? typeof value === "number" || value === "infinity"
          : false;
    if (!ok) problems.push(`${path}.${key} must be ${key.startsWith("max") ? 'a number or "infinity"' : "a number"}`);
  }
}

type GaugeOptions = WidgetStyle & {
  total?: WidgetNumber;
  label?: string;
  style?: "circular" | "circularCapacity" | "linear";
};
type DateOptions = WidgetStyle & { style?: "time" | "date" | "relative" | "offset" };

export const w = {
  vstack: (children: WidgetNode[], style: WidgetStyle & { spacing?: number } = {}): WidgetNode => ({
    type: "vstack",
    children,
    ...style,
  }),
  hstack: (children: WidgetNode[], style: WidgetStyle & { spacing?: number } = {}): WidgetNode => ({
    type: "hstack",
    children,
    ...style,
  }),
  zstack: (children: WidgetNode[], style: WidgetStyle = {}): WidgetNode => ({ type: "zstack", children, ...style }),
  spacer: (minLength?: number): WidgetNode => ({ type: "spacer", ...(minLength === undefined ? {} : { minLength }) }),
  text: (text: string, style: WidgetStyle = {}): WidgetNode => ({ type: "text", text, ...style }),
  symbol: (name: string, style: WidgetStyle = {}): WidgetNode => ({ type: "symbol", name, ...style }),
  /** A PNG the app lists in `widgets.images`, by that name: it fills its `frame`, or keeps its own size without one. iOS only. */
  image: (name: string, style: WidgetStyle = {}): WidgetNode => ({ type: "image", name, ...style }),
  progress: (value: WidgetNumber, style: WidgetStyle & { total?: WidgetNumber } = {}): WidgetNode => ({
    type: "progress",
    value,
    ...style,
  }),
  gauge: (value: WidgetNumber, options: GaugeOptions = {}): WidgetNode => ({ type: "gauge", value, ...options }),
  timer: (date: WidgetNumber, style: WidgetStyle = {}): WidgetNode => ({ type: "timer", date, ...style }),
  date: (date: WidgetNumber, options: DateOptions = {}): WidgetNode => ({ type: "date", date, ...options }),
  button: (
    action: string,
    children: WidgetNode[],
    options: WidgetStyle & { spacing?: number; toggle?: string } = {},
  ): WidgetNode => ({ type: "button", action, children, ...options }),
};
