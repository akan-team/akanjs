# `akanjs/client/native/live-activity`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export declare const ACTIVITY_DATA_BYTES = 4096;

export declare const ACTIVITY_SLOTS: readonly [
    "lockScreen",
    "compactLeading",
    "compactTrailing",
    "minimal",
    "expandedLeading",
    "expandedTrailing",
    "expandedCenter",
    "expandedBottom"
];

export type ActivitySlot = (typeof ACTIVITY_SLOTS)[number];

export type ActivityTemplate = {
    lockScreen: WidgetNode;
} & Partial<Record<Exclude<ActivitySlot, "lockScreen">, WidgetNode>> & {
    background?: WidgetColor;
    tint?: WidgetColor;
    url?: string;
    android?: AndroidLiveUpdate;
};

export interface AndroidLiveUpdate {
    title: string;
    text?: string;
    progress?: WidgetNumber;
    total?: WidgetNumber;
    chip?: string;
    timer?: WidgetNumber;
}

export interface LiveActivity {
    id: string;
    kind: string;
    state: LiveActivityState;
    data: Record<string, unknown>;
    pushToken?: string;
}

export interface LiveActivityAlert {
    title: string;
    body: string;
}

export interface LiveActivityApi extends Omit<LiveActivityNativeApi, "setTemplate"> {
    setTemplate(options: {
        kind: string;
        template: ActivityTemplate;
    }): Promise<void>;
}

export interface LiveActivityEvents {
    pushToken: {
        id: string;
        kind: string;
        token: string;
    };
    pushToStartToken: {
        token: string;
    };
    state: {
        id: string;
        kind: string;
        state: LiveActivityState;
    };
    started: LiveActivity;
}

export interface LiveActivityNativeApi {
    setTemplate(options: {
        kind: string;
        template: unknown;
    }): Promise<void>;
    getStatus(): Promise<LiveActivityStatus>;
    start(options: {
        kind: string;
        data: Record<string, unknown>;
        staleDate?: number;
        relevanceScore?: number;
        push?: boolean;
    }): Promise<{
        id: string;
    }>;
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
    list(): Promise<{
        activities: LiveActivity[];
    }>;
}

export type LiveActivityState = "active" | "dismissed" | "ended" | "pending" | "stale";

export interface LiveActivityStatus {
    enabled: boolean;
    frequentPushes: boolean;
    pushToStartToken?: string;
}

export declare const activityTemplateProblems: (template: unknown) => string[];

export declare const liveActivity: Plugin<LiveActivityApi, LiveActivityEvents>;
```
