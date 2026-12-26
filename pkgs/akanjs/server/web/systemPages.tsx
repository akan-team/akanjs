import type { ReactNode } from "react";
import { applySecurityHeaders } from "../assetHeaders";
import { ScriptPolicy, type ScriptPolicySources } from "../scriptPolicy";
import { systemPageText } from "../shared/systemPage.dictionary";
import {
  createSubRouteIndexDocument,
  createSystemPageDocument,
  getSubRouteIndexHref,
  type SubRouteIndexOptions,
  SYSTEM_PAGE_COPY,
  type SystemPageKind,
  type SystemPageOptions,
} from "../shared/systemPageDocument";
import { type Unready, UnreadyAnswer } from "../shared/unready";

export interface SystemPageResponseOptions extends SystemPageOptions {
  method?: string;
  unready?: Unready | null;
}

export interface SubRouteIndexResponseOptions extends SubRouteIndexOptions {
  method?: string;
}

export { getSystemPageHomeHref } from "../shared/systemPageDocument";

export async function createSystemPageResponse({ unready, ...options }: SystemPageResponseOptions): Promise<Response> {
  const scriptNonce = options.script ? ScriptPolicy.createNonce() : undefined;
  const response = await renderDocumentResponse({
    status: SYSTEM_PAGE_COPY[options.kind].status,
    method: options.method,
    scripts: { nonce: scriptNonce },
    document: () => createSystemPageDocument({ ...options, scriptNonce }),
    fallbackText: () => createSystemPageFallbackText(options.kind, options.lang),
  });
  UnreadyAnswer.name(response.headers, unready);
  return response;
}

export async function createSubRouteIndexResponse(options: SubRouteIndexResponseOptions): Promise<Response> {
  return await renderDocumentResponse({
    status: 200,
    method: options.method,
    document: () => createSubRouteIndexDocument(options),
    fallbackText: () => options.basePaths.map((basePath) => getSubRouteIndexHref(options.locale, basePath)).join("\n"),
  });
}

export function createSystemPageHeaders(scripts?: ScriptPolicySources, directives?: string): Headers {
  return applySecurityHeaders(
    new Headers({
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    }),
    { html: true, scripts, directives },
  );
}

export function createSystemPageFallbackText(kind: SystemPageKind, lang?: string): string {
  const copy = SYSTEM_PAGE_COPY[kind];
  return `${copy.status} ${systemPageText(lang, copy.eyebrow)}`;
}

async function renderDocumentResponse({
  status,
  method,
  scripts,
  document,
  fallbackText,
}: {
  status: number;
  method?: string;
  scripts?: ScriptPolicySources;
  document: () => ReactNode;
  fallbackText: () => string;
}): Promise<Response> {
  const headers = createSystemPageHeaders(scripts);
  if (method === "HEAD") return new Response(null, { status, headers });

  try {
    const { renderToReadableStream } = await import("react-dom/server.browser");
    const stream = await renderToReadableStream(document());
    return new Response(stream, { status, headers });
  } catch {
    return new Response(fallbackText(), {
      status,
      headers: applySecurityHeaders(
        new Headers({
          "Content-Type": "text/plain; charset=utf-8",
          "Cache-Control": "no-store",
        }),
      ),
    });
  }
}
