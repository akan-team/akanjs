import type { PromiseOrObject } from "akanjs/base";
import { Logger } from "akanjs/common";

export interface CsrHead {
  title?: string;
  /** By name: `description`, `robots`, `og:title`. An Open Graph name is written as `property`, the rest as `name`. */
  meta?: { [name: string]: string | null | undefined };
  canonical?: string;
}

export type CsrHeadHook = (req: Request) => PromiseOrObject<Response | CsrHead | null | undefined>;

export class CsrHeadWriter {
  static readonly #property = /^(og|article|book|profile|video|music|fb):/;
  static readonly #logger = new Logger("CsrHead");
  static #hook: CsrHeadHook | null = null;

  static use(hook: CsrHeadHook | null) {
    CsrHeadWriter.#hook = hook;
  }

  static async resolve(req: Request): Promise<Response | CsrHead | null> {
    if (!CsrHeadWriter.#hook) return null;
    try {
      return (await CsrHeadWriter.#hook(req)) ?? null;
    } catch (error) {
      CsrHeadWriter.#logger.error(`The CSR head of ${new URL(req.url).pathname} failed: ${String(error)}`);
      return null;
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
