import path from "node:path";

export class HtmlInliner {
  static inlineStyle(html: string, css: string): string {
    return HtmlInliner.injectBeforeHeadEnd(html, HtmlInliner.createInlineStyle(css));
  }

  static async inlineScripts(html: string, htmlPath: string): Promise<{ html: string; jsFiles: string[] }> {
    const jsFiles: string[] = [];
    const next = await HtmlInliner.replaceModuleScriptSrc(html, async (src) => {
      const jsPath = HtmlInliner.resolveHtmlAssetPath(htmlPath, src);
      jsFiles.push(jsPath);
      return await Bun.file(jsPath).text();
    });
    return { html: next, jsFiles };
  }

  // Bun hoists the module script into <head> and a React bundle contains "</head>" as text, so positions come from a
  // copy with script/style/comment bodies blanked. Never prepends: that would reverse the caller's cascade order.
  static injectBeforeHeadEnd(html: string, snippet: string): string {
    const scannable = HtmlInliner.blankEmbeddedContent(html);
    const headEnd = scannable.search(/<\/head\s*>/i);
    if (headEnd !== -1) return `${html.slice(0, headEnd)}${snippet}\n${html.slice(headEnd)}`;
    const bodyStart = scannable.search(/<body(?:\s|>)/i);
    if (bodyStart !== -1) return `${html.slice(0, bodyStart)}${snippet}\n${html.slice(bodyStart)}`;
    return `${html}\n${snippet}`;
  }

  // An unclosed body runs to EOF, as the HTML tokenizer reads it; that also keeps the scan linear.
  static blankEmbeddedContent(html: string): string {
    return html.replace(
      /<script\b[^>]*>[\s\S]*?(?:<\/script(?:[\s/][^<>]*)?>|$)|<style\b[^>]*>[\s\S]*?(?:<\/style(?:[\s/][^<>]*)?>|$)|<!--[\s\S]*?(?:--!?>|$)/gi,
      (match) => " ".repeat(match.length),
    );
  }

  static createInlineStyle(css: string): string {
    return `<style data-akan-css="active">\n${css.replace(/<\/style/gi, "<\\/style")}\n</style>`;
  }

  static async replaceModuleScriptSrc(
    html: string,
    loadScript: (src: string) => Promise<string> | string,
  ): Promise<string> {
    const scriptRe = /<script\b(?=[^>]*\btype=["']module["'])(?=[^>]*\bsrc=["']([^"']+)["'])[^>]*>\s*<\/script>/gi;
    let result = "";
    let lastIndex = 0;
    let matched = false;
    for (const match of html.matchAll(scriptRe)) {
      const full = match[0];
      const src = match[1];
      if (match.index === undefined || !src) continue;
      matched = true;
      result += html.slice(lastIndex, match.index);
      result += `<script type="module">\n${HtmlInliner.escapeInlineScript(await loadScript(src))}\n</script>`;
      lastIndex = match.index + full.length;
    }
    if (!matched) return html;
    return result + html.slice(lastIndex);
  }

  static escapeInlineScript(source: string): string {
    return source.replace(/<\/script/gi, "<\\/script");
  }

  static resolveHtmlAssetPath(htmlPath: string, src: string): string {
    if (/^[a-z][a-z0-9+.-]*:/i.test(src) || src.startsWith("//")) {
      throw new Error(`[csr-build] cannot inline external script: ${src}`);
    }
    const normalized = src.startsWith("/") ? src.slice(1) : src;
    return path.resolve(path.dirname(htmlPath), normalized);
  }
}
