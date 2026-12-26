# `akanjs/client/native/calendar`

Generated from the declaration emit by `bun run api:report`. Do not edit it by hand.

```ts
export type AddOutcome = "cancelled" | "saved" | "unknown";

export interface CalendarApi {
    addEvent(event: NewEvent): Promise<{
        result: AddOutcome;
    }>;
}

export interface NewEvent {
    title: string;
    start: number;
    end: number;
    allDay?: boolean;
    location?: string;
    notes?: string;
    alertMinutes?: number;
}

export declare const calendar: import("akanjs/client/native.ts").Plugin<CalendarApi, Record<never, never>>;
```
