import { definePlugin } from "../../../packages/core/src/index.ts";

export interface Shortcut {
  /** Your own name for it. */
  id: string;
  /** What the person reads, such as a chat's name. */
  title: string;
  /** A page of the app: `/chat/42`. */
  url: string;
  icon?: ShortcutIcon;
}

export interface ShortcutIcon {
  /** An SF Symbol, for iOS. Android and Windows show the app's own icon. */
  symbol?: string;
}

/**
 * What the app's icon offers by a long press or a right click, after the ones `native.shortcuts` lists. Each opens its
 * page as a deep link does.
 */
export interface ShortcutsApi {
  /**
   * Shows these and no others of the page's own, in this order, until the user signs out. An empty list takes them away.
   * The system shows as many as it has room for: a phone four, those of `native.shortcuts` among them.
   */
  set(args: { shortcuts: Shortcut[] }): Promise<void>;
}

export const shortcuts = definePlugin<ShortcutsApi>("shortcuts", { methods: ["set"] });
