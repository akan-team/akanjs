# `akanjs/client/native/widget`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface InstalledWidget {
    kind: string;
    family: WidgetFamily;
}

export interface ViewTemplateShape {
    slots: readonly string[];
    slotsAre: string;
    required: readonly string[];
    colors: readonly string[];
    links: readonly string[];
    sections?: Record<string, (value: unknown, path: string) => string[]>;
}

export declare const WIDGET_FAMILIES: readonly WidgetFamily[];

export declare const WIDGET_LIMITS: {
    readonly bytes: number;
    readonly nodes: 400;
    readonly depth: 24;
};

export interface WidgetAction {
    kind: string;
    action: string;
    at: number;
    on?: boolean;
}

export type WidgetAlign = "bottom" | "bottomLeading" | "bottomTrailing" | "center" | "leading" | "top" | "topLeading" | "topTrailing" | "trailing";

export interface WidgetApi {
    setTemplate(options: {
        kind: string;
        template: WidgetTemplate;
    }): Promise<void>;
    setData(options: {
        kind: string;
        data: Record<string, unknown>;
    }): Promise<void>;
    reload(options?: {
        kind?: string;
    }): Promise<void>;
    getInstalled(): Promise<{
        widgets: InstalledWidget[];
    }>;
    requestPin(options: {
        kind: string;
    }): Promise<{
        requested: boolean;
    }>;
    setControl(options: {
        id: string;
        on: boolean;
    }): Promise<void>;
}

export type WidgetColor = "accent" | "background" | "danger" | "primary" | "secondary" | "success" | "tertiary" | "warning" | `#${string}`;

export interface WidgetEvents {
    action: WidgetAction;
}

export type WidgetFamily = "circular" | "inline" | "large" | "medium" | "rectangular" | "small";

export type WidgetFont = "body" | "callout" | "caption" | "caption2" | "footnote" | "headline" | "largeTitle" | "subheadline" | "title" | "title2" | "title3";

export interface WidgetNativeApi {
    setTemplate(options: {
        kind: string;
        template: unknown;
    }): Promise<void>;
    setData(options: {
        kind: string;
        data: Record<string, unknown>;
    }): Promise<void>;
    reload(options: {
        kind?: string;
    }): Promise<void>;
    getInstalled(): Promise<{
        widgets: InstalledWidget[];
    }>;
    requestPin(options: {
        kind: string;
    }): Promise<{
        requested: boolean;
    }>;
    setControl(options: {
        id: string;
        on: boolean;
    }): Promise<void>;
}

export type WidgetNode = (WidgetStyle & {
    type: "button";
    action: string;
    children: WidgetNode[];
    spacing?: number;
    toggle?: string;
}) | (WidgetStyle & {
    type: "date";
    date: WidgetNumber;
    style?: "date" | "offset" | "relative" | "time";
}) | (WidgetStyle & {
    type: "gauge";
    value: WidgetNumber;
    total?: WidgetNumber;
    label?: string;
    style?: "circular" | "circularCapacity" | "linear";
}) | (WidgetStyle & {
    type: "hstack" | "vstack" | "zstack";
    spacing?: number;
    children: WidgetNode[];
}) | (WidgetStyle & {
    type: "image";
    name: string;
}) | (WidgetStyle & {
    type: "progress";
    value: WidgetNumber;
    total?: WidgetNumber;
}) | (WidgetStyle & {
    type: "symbol";
    name: string;
}) | (WidgetStyle & {
    type: "text";
    text: string;
}) | (WidgetStyle & {
    type: "timer";
    date: WidgetNumber;
}) | {
    type: "spacer";
    minLength?: number;
    when?: string;
};

export type WidgetNumber = number | string;

export interface WidgetStyle {
    font?: WidgetFont;
    weight?: WidgetWeight;
    design?: "default" | "monospaced" | "rounded" | "serif";
    color?: WidgetColor;
    align?: WidgetAlign;
    padding?: number;
    opacity?: number;
    lineLimit?: number;
    frame?: {
        width?: number;
        height?: number;
        maxWidth?: "infinity" | number;
        maxHeight?: "infinity" | number;
    };
    when?: string;
    url?: string;
}

export type WidgetTemplate = {
    default: WidgetNode;
} & Partial<Record<WidgetFamily, WidgetNode>> & {
    background?: WidgetColor;
    url?: string;
};

export type WidgetWeight = "bold" | "heavy" | "light" | "medium" | "regular" | "semibold";

export declare const isNumberOrPath: (v: unknown) => boolean;

export declare function viewTemplateProblems(template: unknown, shape: ViewTemplateShape): string[];

export declare const w: {
    vstack: (children: WidgetNode[], style?: WidgetStyle & {
        spacing?: number;
    }) => WidgetNode;
    hstack: (children: WidgetNode[], style?: WidgetStyle & {
        spacing?: number;
    }) => WidgetNode;
    zstack: (children: WidgetNode[], style?: WidgetStyle) => WidgetNode;
    spacer: (minLength?: number) => WidgetNode;
    text: (text: string, style?: WidgetStyle) => WidgetNode;
    symbol: (name: string, style?: WidgetStyle) => WidgetNode;
    image: (name: string, style?: WidgetStyle) => WidgetNode;
    progress: (value: WidgetNumber, style?: WidgetStyle & {
        total?: WidgetNumber;
    }) => WidgetNode;
    gauge: (value: WidgetNumber, options?: GaugeOptions) => WidgetNode;
    timer: (date: WidgetNumber, style?: WidgetStyle) => WidgetNode;
    date: (date: WidgetNumber, options?: DateOptions) => WidgetNode;
    button: (action: string, children: WidgetNode[], options?: WidgetStyle & {
        spacing?: number;
        toggle?: string;
    }) => WidgetNode;
};

export declare const widget: Plugin<WidgetApi, WidgetEvents>;

export declare const widgetTemplateProblems: (template: unknown) => string[];
```

## Referenced, not exported

The declarations above name these, and no entry point exports them.

```ts
type DateOptions = WidgetStyle & {
    style?: "date" | "offset" | "relative" | "time";
};

type GaugeOptions = WidgetStyle & {
    total?: WidgetNumber;
    label?: string;
    style?: "circular" | "circularCapacity" | "linear";
};
```
