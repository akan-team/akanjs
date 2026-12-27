import { FirefoxView } from "./firefoxView.fixture";

/** What of `Bun.WebView` the browser suites use, which `FirefoxView` has too. */
export type BrowserView = Pick<
  Bun.WebView,
  "navigate" | "reload" | "evaluate" | "press" | "type" | "click" | "scroll" | "resize" | "cdp" | "close"
>;

export interface BrowserViewOptions {
  width: number;
  height: number;
  /** Extra arguments of Chrome's. */
  argv?: string[];
  /** Firefox's settings, as `about:config` names them. */
  preferences?: Record<string, string | number | boolean>;
  console?: (type: string, ...args: unknown[]) => void;
}

/** The browser a suite is run in: Chrome, or Firefox where `AKAN_BROWSER` says so. */
export const browserName: "chrome" | "firefox" = process.env.AKAN_BROWSER === "firefox" ? "firefox" : "chrome";

export const openBrowser = (options: BrowserViewOptions): BrowserView => {
  if (browserName === "firefox") return new FirefoxView(options);
  const { argv, console, width, height } = options;
  return new Bun.WebView({ backend: argv ? { type: "chrome", argv } : "chrome", width, height, console });
};
