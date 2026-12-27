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

type BrowserName = "chrome" | "firefox" | "webkit";

/** The browser a suite is run in: Chrome, or what `AKAN_BROWSER` names. WebKit is there on a Mac only, without `cdp`. */
export const browserName: BrowserName =
  process.env.AKAN_BROWSER === "firefox" || process.env.AKAN_BROWSER === "webkit" ? process.env.AKAN_BROWSER : "chrome";

export const openBrowser = (options: BrowserViewOptions): BrowserView => {
  if (browserName === "firefox") return new FirefoxView(options);
  const { argv, console, width, height } = options;
  if (browserName === "webkit") {
    //? WebKit has no pretended camera: a suite that asks for one would put a real permission dialog on the Mac's screen.
    if (argv) throw new Error("this suite needs settings that Bun.WebView gives to Chrome only");
    return new Bun.WebView({ backend: "webkit", width, height, console });
  }
  return new Bun.WebView({ backend: argv ? { type: "chrome", argv } : "chrome", width, height, console });
};
