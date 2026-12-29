import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { type ReactNode, Suspense } from "react";
import { page } from "../client/route/routeBuilders";
import { router } from "../client/router";
import { scriptHashes, scriptNonce } from "../client/scriptPolicy";
import type { PagesContext } from "./worker/routeTreeBuilder";

export const declaredSnippet = "window.dataLayer=window.dataLayer||[];";
export const noncedSnippet = "window.noncedRan=true;";
export const declaredHash = `sha256-${createHash("sha256").update(declaredSnippet).digest("base64")}`;

export const manyDeclaredHashes = Array.from(
  { length: 40 },
  (_, index) => `sha256-${createHash("sha256").update(`declared ${index}`).digest("base64")}`,
);
export const boundaryCount = 34;

const shellSent = async (sent?: string) => {
  while (sent && !existsSync(sent)) await Bun.sleep(5);
};
/** Lets the page go on once its shell went out: the page is drawn in another process, so a file tells it. */
export const afterShell = async (get: (href: string) => Promise<Response>, pathname: string, dir: string) => {
  const sent = path.join(dir, crypto.randomUUID());
  const res = await get(`${pathname}?sent=${encodeURIComponent(sent)}`);
  writeFileSync(sent, "");
  return res;
};

const Late = async ({ index, sent }: { index: number; sent?: string }) => {
  await shellSent(sent);
  return <b>late {index}</b>;
};

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({
    default: ({ children }: { children: ReactNode }) => <main>root:{children}</main>,
  }),
  "./plain/_index.tsx": async () => ({
    default: page().render(() => <p id="plain">plain content</p>),
  }),
  "./streamed/_index.tsx": async () => ({
    default: page()
      .loading(() => <i>page loading</i>)
      .search("sent", String)
      .render(async ({ sent }) => {
        await shellSent(sent);
        return <p>loaded content</p>;
      }),
  }),
  "./hashed/_index.tsx": async () => ({
    default: page()
      .head(() => {
        scriptHashes(declaredHash);
        // eslint-disable-next-line react/no-danger -- a constant snippet, named by hash in the policy
        return <script dangerouslySetInnerHTML={{ __html: declaredSnippet }} />;
      })
      .render(() => <p>hashed content</p>),
  }),
  "./nonced/_index.tsx": async () => ({
    default: page()
      .head(() => (
        // eslint-disable-next-line react/no-danger -- a constant snippet, run under the response's nonce
        <script nonce={scriptNonce()} dangerouslySetInnerHTML={{ __html: noncedSnippet }} />
      ))
      .render(() => <p>nonced content</p>),
  }),
  "./echoed/_index.tsx": async () => ({
    default: page().render(() => <p>{`nonce:${scriptNonce() ?? "none"}`}</p>),
  }),
  "./declares/_index.tsx": async () => ({
    default: page()
      .head(() => {
        scriptHashes(...manyDeclaredHashes);
        return <meta name="declares" content="many" />;
      })
      .render(() => <p>declares many</p>),
  }),
  "./boundaries/_index.tsx": async () => ({
    default: page()
      .search("sent", String)
      .render(({ sent }) => (
        <div>
          {Array.from({ length: boundaryCount }, (_, index) => (
            <Suspense key={index} fallback={<i>waiting</i>}>
              <Late index={index} sent={sent} />
            </Suspense>
          ))}
        </div>
      )),
  }),
  "./late/_index.tsx": async () => ({
    default: page()
      .loading(() => <i>late loading</i>)
      .search("sent", String)
      .render(async ({ sent }) => {
        await shellSent(sent);
        return router.redirect("/plain");
      }),
  }),
};
