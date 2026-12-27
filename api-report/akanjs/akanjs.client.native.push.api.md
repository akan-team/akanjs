# `akanjs/client/native/push`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export interface PushAction {
    actionId: string;
    text?: string;
    message: PushMessage;
}

export interface PushAnswers {
    url: string;
    notSent: string;
}

export interface PushApi extends Omit<PushNativeApi, "register"> {
    register(args?: PushRegisterOptions): Promise<PushToken>;
}

export interface PushButton {
    id: string;
    title: PushButtonTitle;
    input?: boolean;
    locked?: boolean;
    opens?: boolean;
}

export type PushButtonTitle = Record<string, string> | string;

export type PushButtons = Record<string, readonly [
    PushButton,
    PushButton?,
    PushButton?
]>;

export interface PushConnect {
    url: string;
    userId: string;
}

export interface PushDrawnButton {
    id: string;
    title: string;
    input?: boolean;
    locked?: boolean;
    opens?: boolean;
}

export interface PushDrawnSet {
    name: string;
    buttons: PushDrawnButton[];
}

export interface PushEvents {
    token: PushToken;
    received: PushMessage;
    action: PushAction;
    revoked: {
        token: string;
    };
}

export interface PushMessage {
    id?: string;
    title?: string;
    body?: string;
    data: Record<string, unknown>;
    late?: boolean;
}

export interface PushNativeApi {
    checkPermission(): Promise<{
        display: PushPermissionState;
    }>;
    requestPermission(): Promise<{
        display: PushPermissionState;
    }>;
    register(args?: {
        buttons?: PushDrawnSet[];
        answers?: PushAnswers;
    }): Promise<PushToken>;
    unregister(): Promise<void>;
    setForegroundPresentation(args: PushPresentation): Promise<void>;
    connect(args: PushConnect): Promise<void>;
}

export type PushPermissionState = "denied" | "granted" | "prompt" | "prompt-with-rationale";

export interface PushPresentation {
    banner?: boolean;
    list?: boolean;
    sound?: boolean;
    badge?: boolean;
    except?: PushPresentationExcept;
}

export interface PushPresentationExcept {
    key: string;
    values: string[];
}

export type PushProvider = "akan" | "apns" | "fcm";

export interface PushRegisterOptions {
    buttons?: PushButtons;
    answers?: PushAnswers;
}

export interface PushToken {
    token: string;
    provider: PushProvider;
    platform: "android" | "ios" | "linux" | "macos" | "windows";
    draws?: string[];
}

export declare const push: Plugin<PushApi, PushEvents>;

export declare const pushDrawnSets: (buttons: PushButtons, language: string) => PushDrawnSet[];

export declare function usePushEvent<E extends keyof PushEvents & string>(event: E, handler: (data: PushEvents[E]) => void): void;
```
