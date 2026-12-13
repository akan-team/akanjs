import { ShellState } from "akanjs/client";
import { Responsive, responsiveWidths } from "akanjs/constant";
import { type Account, getDefaultAccount } from "akanjs/fetch";
import type { SignalType } from "akanjs/signal";
import { ShellMirror } from "./shellMirror";
import { store } from "./store";
import { StoreRegistry } from "./storeRegistry";

const defaultMessage = {
  type: "info" as "info" | "success" | "error" | "warning" | "loading",
  content: "",
  duration: 3, // seconds
  key: Math.random().toString(36).slice(2, 15),
};

export type BaseSearchParamsState = { [key: string]: string | string[] };

export class BaseStore extends store("base" as const, () => ({
  csrLoaded: false,
  ...ShellState.initial(),
  innerWidth: 0,
  innerHeight: 0,
  responsive: "md" as Responsive["value"],
  tryJwt: null as string | null,
  trySignalType: "restapi" as SignalType,
  tryGuards: [] as string[],
  tryAccount: getDefaultAccount() as Account<{ [key: string]: string | undefined }>,
  devMode: false,
  currentPath: "" as string,
})) {
  setDevMode(value: boolean) {
    this.set({ devMode: value });
    localStorage.setItem("devMode", value.toString());
  }
  setWindowSize() {
    if (typeof window === "undefined") return;
    const responsive = Responsive.values[responsiveWidths.findIndex((w) => w < window.innerWidth)];
    this.set({ innerWidth: window.innerWidth, innerHeight: window.innerHeight, responsive });
  }
  showMessage(message: { content: string | string[] } & Partial<typeof defaultMessage>) {
    message.key ??= Math.random().toString(36).slice(2, 15);
    const { messages } = this.get();
    this.set({
      messages: ShellState.messagesWith(messages, { ...defaultMessage, ...message } as typeof defaultMessage),
    });
  }
  hideMessage(key: string) {
    const { messages } = this.get();
    this.set({ messages: messages.filter((m) => m.key !== key) });
  }
}
export const base = StoreRegistry.register(BaseStore);

export class RootStore extends StoreRegistry.merge("root" as const, BaseStore) {}

export const st = StoreRegistry.build(RootStore);

ShellMirror.bind(StoreRegistry.instance);
