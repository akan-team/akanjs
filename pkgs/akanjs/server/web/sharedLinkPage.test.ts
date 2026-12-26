import { afterEach, expect, test } from "bun:test";
import { installMockHost, type MockHost } from "@akanjs/native/core/testing";
import { shareTarget, toManifestJson } from "akanjs/client";
import { incoming } from "akanjs/client/native/incoming";
import { ScriptPolicy } from "../scriptPolicy";
import { SharedLinkPage } from "./sharedLinkPage";

const stored = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => void stored.set(key, value),
  removeItem: (key: string) => void stored.delete(key),
};
const originalWindow = globalThis.window;
let host: MockHost | null = null;

afterEach(() => {
  stored.clear();
  host?.uninstall();
  host = null;
  Object.assign(globalThis, { window: originalWindow });
});

const get = (href: string, init?: RequestInit) => {
  const url = new URL(href, "https://app.example");
  return SharedLinkPage.answer(new Request(url, init), url);
};

//? As the browser fills the manifest's GET form: every named field, empty when the other app gave none.
const sharedHref = (shared: { title?: string; text?: string; url?: string }) => {
  const { action, params } = shareTarget("/en/incoming?tab=new");
  const url = new URL(action, "https://app.example");
  for (const key of ["title", "text", "url"] as const) url.searchParams.set(params[key], shared[key] ?? "");
  return url.href;
};

const open = (href: string) => {
  const went: string[] = [];
  new Function("location", "localStorage", SharedLinkPage.script)(
    { href, replace: (next: string) => went.push(next) },
    localStorage,
  );
  return went;
};

test("a manifest's share target names the page and the fields the server knows", () => {
  expect(toManifestJson({ shareTarget: shareTarget("/incoming") })).toEqual({
    share_target: {
      action: "/incoming",
      method: "GET",
      params: { title: "akan-share-title", text: "akan-share-text", url: "akan-share-url" },
    },
  });
});

test("the files an installed app opens keep their MIME types in the web manifest", () => {
  const accept = { "application/vnd.my-app.board": [".board"], "image/*": [".png"] };
  expect(toManifestJson({ fileHandlers: [{ action: "/incoming", accept }] })).toEqual({
    file_handlers: [{ action: "/incoming", accept }],
  });
});

test("a share is answered by a page of its own that nothing keeps, frames or adds to", async () => {
  const response = get(sharedHref({ text: "</script><b>x" }));
  expect(response?.status).toBe(200);
  const html = (await response?.text()) ?? "";
  expect(html).not.toContain("<b>");
  expect(response?.headers.get("cache-control")).toBe("no-store");
  expect(response?.headers.get("referrer-policy")).toBe("no-referrer");
  const [script] = ScriptPolicy.scriptsOf(html);
  expect(response?.headers.get("content-security-policy")).toContain(
    `script-src ${ScriptPolicy.hashOf(script?.text ?? "")};`,
  );
});

test("any other request goes on to the site", () => {
  expect(get("/en/incoming?tab=new&text=x")).toBeNull();
  expect(get(sharedHref({ text: "x" }), { method: "POST" })).toBeNull();
});

test("the shared text waits in the browser, where the inbox finds it, and leaves the address", async () => {
  expect(open(sharedHref({ title: "News", text: "A good read https://example.com/a" }))).toEqual([
    "https://app.example/en/incoming?tab=new",
  ]);
  expect(open(sharedHref({}))).toEqual(["https://app.example/en/incoming?tab=new"]);
  host = installMockHost({ platform: "web" });
  Object.assign(globalThis, { window: { localStorage } });
  const { items } = await incoming.list();
  expect(items).toEqual([
    {
      id: expect.any(String),
      kind: "share",
      at: expect.any(Number),
      title: "News",
      text: "A good read",
      url: "https://example.com/a",
      files: [],
      skipped: [],
    },
  ]);
});

test("the browser keeps the last twenty, and a storage it cannot read does not stop the page", () => {
  for (let index = 0; index < 25; index++) open(sharedHref({ text: `text ${index}` }));
  const kept = JSON.parse(stored.get("akan:incoming") ?? "[]") as { text: string }[];
  expect(kept.map(({ text }) => text)).toEqual(Array.from({ length: 20 }, (_, index) => `text ${index + 5}`));
  stored.set("akan:incoming", "{");
  expect(open(sharedHref({ text: "x" }))).toHaveLength(1);
});
