import { until } from "../../../pkgs/akanjs/test/until";

/** A tab on the app, whose own code is reached as `sides.fetch` and `sides.st`. */
export class OpenPage {
  readonly #view = new Bun.WebView({
    width: 1000,
    height: 700,
    backend: process.platform === "darwin" ? "webkit" : { type: "chrome", url: false },
  });

  static async open(url: string) {
    const page = new OpenPage();
    await page.#view.navigate(url);
    return page;
  }

  /** A page that is moving away answers nothing. */
  async shows(expression: string) {
    return await this.#view.evaluate<boolean>(`!!(${expression})`).catch(() => false);
  }

  async untilShown(expression: string, withinMs = 15_000) {
    await until(async () => await this.shows(expression), withinMs);
  }

  /** The page's own code runs, and it is not only the server's HTML. */
  async untilItAnswers() {
    await this.untilShown("window.sides");
  }

  /** A list may come after the page it is on. */
  async press(selector: string) {
    await this.untilShown(`document.querySelector(${JSON.stringify(selector)})`);
    await this.#view.evaluate(`void document.querySelector(${JSON.stringify(selector)}).click()`);
  }

  async back() {
    await this.#view.evaluate("history.back()");
  }

  async run<T>(expression: string): Promise<T> {
    const text = await this.#view.evaluate<string>(`(async () => JSON.stringify((await (${expression})) ?? null))()`);
    return JSON.parse(text) as T;
  }

  close() {
    this.#view.close();
  }
}
