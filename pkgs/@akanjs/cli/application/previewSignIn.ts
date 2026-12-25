import type { App } from "@akanjs/devkit/command";
import type { PreviewSession } from "@akanjs/devkit/preview";
import type { AppPreviewOptions } from "./appPreview";

export class PreviewSignIn {
  //? Any document of the origin can write its cookies; this one is answered without a render.
  static readonly sessionPath = "/_akan/app/health";
  static readonly #cookieName = /^[\w!#$%&'*+.^`|~:-]+$/;

  static async sessionOf(
    app: Pick<App, "name" | "getConfig">,
    options: Pick<AppPreviewOptions, "as" | "anonymous">,
    origin: string,
  ): Promise<PreviewSession | null> {
    if (options.anonymous) return null;
    const as = options.as ?? null;
    const { preview = {} } = await app.getConfig();
    const where = `preview.signIn in apps/${app.name}/akan.config.ts`;
    if (!preview.signIn) {
      if (as) throw new Error(`--as ${as} needs ${where}, which is not declared.`);
      return null;
    }
    let answer: Response | Record<string, string>;
    try {
      answer = await preview.signIn({ origin, as });
    } catch (error) {
      throw new Error(`${where} threw: ${error instanceof Error ? error.message : String(error)}`);
    }
    const cookies =
      answer instanceof Response
        ? await PreviewSignIn.#answerCookies(answer, where)
        : PreviewSignIn.#namedCookies(answer, where);
    if (!cookies.length)
      throw new Error(
        `${where} opened no session: its answer set no cookie. Pass --anonymous to open the pages without one.`,
      );
    return { url: `${origin}${PreviewSignIn.sessionPath}`, cookies };
  }

  static async #answerCookies(answer: Response, where: string) {
    const lines = answer.headers.getSetCookie();
    if (!answer.bodyUsed) await answer.body?.cancel().catch(() => undefined);
    if (!answer.ok) throw new Error(`${where} was answered ${answer.status}, so the preview has no session.`);
    //? A pair with no value is the server expiring a cookie, not setting one.
    return lines.map((line) => line.split(";", 1)[0]?.trim() ?? "").filter((pair) => /^[^=]+=./.test(pair));
  }

  static #namedCookies(answer: unknown, where: string) {
    if (typeof answer !== "object" || answer === null || Array.isArray(answer))
      throw new Error(`${where} has to return the sign-in Response, or the cookies by name.`);
    return Object.entries(answer).flatMap(([name, value]) => {
      if (!PreviewSignIn.#cookieName.test(name))
        throw new Error(`${where} returned "${name}", which is not a cookie name.`);
      return typeof value === "string" && value ? [`${name}=${encodeURIComponent(value)}`] : [];
    });
  }
}
