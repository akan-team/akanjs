import type { TransMessageOption } from "./makePageProto";

export type MessageType = "info" | "success" | "error" | "warning" | "loading";

interface HeldMessage {
  type: MessageType;
  key: string;
  option?: TransMessageOption;
}

declare global {
  var __AKAN_HELD_MESSAGES__: HeldMessage[] | undefined;
}

/** The toasts asked for before the page's `Messages` is mounted, which an effect of the page runs ahead of. */
export class HeldMessages {
  static holder(type: MessageType) {
    return (key: unknown, option?: TransMessageOption) => {
      if (typeof window === "undefined") return;
      //? On globalThis: two client bundles can each carry their own copy of this module.
      globalThis.__AKAN_HELD_MESSAGES__ ??= [];
      globalThis.__AKAN_HELD_MESSAGES__.push({ type, key: key as string, option });
    };
  }

  static take(): HeldMessage[] {
    const held = globalThis.__AKAN_HELD_MESSAGES__ ?? [];
    globalThis.__AKAN_HELD_MESSAGES__ = undefined;
    return held;
  }
}
