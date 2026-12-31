// styleguard-disable inline-color — the standalone status page renders before any theme CSS exists.
import { applySecurityHeaders } from "../assetHeaders";
import { ScriptPolicy } from "../scriptPolicy";

interface GatewayStatusPageProps {
  heading: string;
  detail: string;
  note: string;
  lang?: string;
}

export class GatewayStatusPage {
  //* An answer that says wait and is no page of this kind is a proxy's in front, which would not reload itself. The
  //* address is asked for anew: a reload of what a form's POST got asks whether to send it again. An address with a
  //* fragment is reloaded, as it is not left for itself.
  static readonly #pollScript = `
  const words = (page) => page.getElementById("akan-status")?.textContent;
  const isOver = async (res) => {
    if (![429, 502, 503, 504].includes(res.status)) return true;
    const next = words(new DOMParser().parseFromString(await res.text(), "text/html"));
    return !!next && next !== words(document);
  };
  const poll = async () => {
    try {
      const res = await fetch(location.href, { cache: "no-store", headers: { accept: "text/html" } });
      if (await isOver(res)) { location.hash ? location.reload() : location.replace(location.href); return; }
    } catch {}
    setTimeout(poll, 1000);
  };
  setTimeout(poll, 1000);
`;
  static readonly #scripts = { hashes: [ScriptPolicy.hashOf(GatewayStatusPage.#pollScript)] };

  static headers(contentType: string): Headers {
    const headers = new Headers({ "content-type": contentType, "cache-control": "no-store" });
    return applySecurityHeaders(headers, {
      html: contentType.startsWith("text/html"),
      scripts: GatewayStatusPage.#scripts,
    });
  }

  static html({ heading, detail, note, lang = "en" }: GatewayStatusPageProps) {
    return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${GatewayStatusPage.#escapeHtml(heading)}</title>
<style>
  body { margin: 0; padding: 48px 24px; background: #111827; color: #e5e7eb; font-family: ui-sans-serif, system-ui, sans-serif; }
  main { max-width: 720px; margin: 0 auto; }
  h1 { font-size: 20px; color: #f87171; }
  pre { padding: 16px; border-radius: 8px; background: #1f2937; color: #fca5a5; white-space: pre-wrap; word-break: break-word; }
  p { color: #9ca3af; font-size: 14px; }
</style>
</head>
<body>
<main id="akan-status">
<h1>${GatewayStatusPage.#escapeHtml(heading)}</h1>
<pre>${GatewayStatusPage.#escapeHtml(detail)}</pre>
<p>${GatewayStatusPage.#escapeHtml(note)}</p>
</main>
<script>${GatewayStatusPage.#pollScript}</script>
</body>
</html>`;
  }

  static #escapeHtml(text: string) {
    const replacements: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return text.replace(/[&<>"']/g, (ch) => replacements[ch] ?? ch);
  }
}
