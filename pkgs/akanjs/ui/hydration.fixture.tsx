import { act, type ReactNode } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToReadableStream } from "react-dom/server.browser";
import { createRequestStore } from "../fetch/requestStorage";

/** The HTML a server sends for `node`, drawn with no `window` around and, given a `url`, for a request of its own. */
export const renderOnServer = async (node: ReactNode, { url, drawnAt }: { url?: string; drawnAt?: number } = {}) => {
  const saved = (["window", "document", "__AKAN_REQUEST_STORAGE__"] as const).map(
    (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
  );
  for (const [name] of saved) Reflect.deleteProperty(globalThis, name);
  const store = url ? { ...createRequestStore(new Request(url)), drawnAt } : undefined;
  globalThis.__AKAN_REQUEST_STORAGE__ = { run: (_, draw) => draw(), getStore: () => store };
  try {
    return await new Response(await renderToReadableStream(node)).text();
  } finally {
    for (const [name, descriptor] of saved)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
  }
};

/** `node` hydrated over `html`, with what React complained of meanwhile. */
export const hydrating = async (html: string, node: ReactNode) => {
  const container = document.createElement("div");
  document.body.appendChild(container);
  container.innerHTML = html;
  const errors: string[] = [];
  const consoleError = console.error;
  console.error = (...args: unknown[]) => {
    if (/hydrat|did not match/i.test(String(args[0]))) errors.push(String(args[0]));
  };
  try {
    const root = await act(async (): Promise<Root> =>
      hydrateRoot(container, node, { onRecoverableError: (error) => errors.push(String(error)) }),
    );
    return { container, errors, root };
  } finally {
    console.error = consoleError;
  }
};
