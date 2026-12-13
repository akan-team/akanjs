import type { PromiseOrObject } from "akanjs/base";
import { Logger } from "akanjs/common";

export interface CsrHead {
  title?: string;
  /** By name: `description`, `robots`, `og:title`. An Open Graph name is written as `property`, the rest as `name`. */
  meta?: { [name: string]: string | null | undefined };
  canonical?: string;
}

export type CsrHeadHook = (req: Request) => PromiseOrObject<Response | CsrHead | null | undefined>;

const late = Symbol("late");

export class CsrHeadWriter {
  static readonly #property = /^(og|article|book|profile|video|music|fb):/;
  static readonly #logger = new Logger("CsrHead");
  static #hook: CsrHeadHook | null = null;
  //? A lookup that never answers would hold every page of the app: past this the built document goes out.
  static timeoutMs = 3_000;

  static use(hook: CsrHeadHook | null) {
    CsrHeadWriter.#hook = hook;
  }

  static async resolve(req: Request): Promise<Response | CsrHead | null> {
    if (!CsrHeadWriter.#hook) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pathname = new URL(req.url).pathname;
    try {
      const timedOut = new Promise<typeof late>((resolve) => {
        timer = setTimeout(() => resolve(late), CsrHeadWriter.timeoutMs);
      });
      const head = await Promise.race([CsrHeadWriter.#hook(req), timedOut]);
      if (head !== late) return head ?? null;
      CsrHeadWriter.#logger.error(`The CSR head of ${pathname} gave no answer in ${CsrHeadWriter.timeoutMs}ms`);
      return null;
    } catch (error) {
      CsrHeadWriter.#logger.error(`The CSR head of ${pathname} failed: ${String(error)}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  static write(html: string, head: CsrHead | null): string {
    if (!head) return html;
    const tags = [
      ...Object.entries(head.meta ?? {}).flatMap(([name, content]) =>
        typeof content === "string"
          ? `<meta ${CsrHeadWriter.#property.test(name) ? "property" : "name"}="${CsrHeadWriter.#escape(name)}" content="${CsrHeadWriter.#escape(content)}" />`
          : [],
      ),
      ...(head.canonical ? [`<link rel="canonical" href="${CsrHeadWriter.#escape(head.canonical)}" />`] : []),
    ].join("");
    const title = head.title === undefined ? null : `<title>${CsrHeadWriter.#escape(head.title)}</title>`;
    const built = /<title>[^<]*<\/title>/;
    if (built.test(html)) return html.replace(built, (kept) => `${title ?? kept}${tags}`);
    return html.replace(/<head[^>]*>/, (open) => `${open}${title ?? ""}${tags}`);
  }

  static #escape(text: string): string {
    return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }
}
