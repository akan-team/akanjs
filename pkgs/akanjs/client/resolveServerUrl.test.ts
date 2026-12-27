import { afterEach, describe, expect, test } from "bun:test";
import { resetEnvCache } from "akanjs/base";
import { resolveServerUrl } from "./resolveServerUrl";

const preservedEnv = { ...process.env };
const holder = globalThis as unknown as {
  window?: { location: URL };
  __AKAN_MOUNT__?: string;
  __AKAN_NATIVE__?: { platform: string; env?: Record<string, string> };
  __AKAN_NATIVE_DEV__?: { gateway: string };
};

const onPage = (href: string, env: Record<string, string>) => {
  Object.assign(process.env, {
    AKAN_PUBLIC_APP_NAME: "minimal",
    AKAN_PUBLIC_REPO_NAME: "akan",
    AKAN_PUBLIC_SERVE_DOMAIN: "example.com",
    AKAN_PUBLIC_RENDER_ENV: "csr",
    ...env,
  });
  holder.window = { location: new URL(href) };
  resetEnvCache();
};

afterEach(() => {
  process.env = { ...preservedEnv };
  delete holder.window;
  delete holder.__AKAN_NATIVE__;
  delete holder.__AKAN_NATIVE_DEV__;
  delete holder.__AKAN_MOUNT__;
  resetEnvCache();
});

describe("resolveServerUrl", () => {
  test("a desktop page reaches the file on the server it carries, not on its own app:// origin", () => {
    holder.__AKAN_NATIVE__ = { platform: "macos", env: { PUBLIC_AKAN_SERVER_URL: "http://127.0.0.1:52345" } };
    onPage("app://localhost/en", { AKAN_PUBLIC_ENV: "main" });

    expect(resolveServerUrl("/api/localFile/getBlob/a.png")).toBe("http://127.0.0.1:52345/api/localFile/getBlob/a.png");
  });

  test("under a host's mount every file of the app is below the mount, bundled or stored", () => {
    holder.__AKAN_MOUNT__ = "/apps/ticket";
    onPage("https://host.example/apps/ticket/en", { AKAN_PUBLIC_ENV: "main" });

    expect(resolveServerUrl("/api/localFile/getBlob/a.png")).toBe("/apps/ticket/api/localFile/getBlob/a.png");
    expect(resolveServerUrl("/images/logo.png")).toBe("/apps/ticket/images/logo.png");
    for (const url of ["https://cdn.example.com/a.png", "//cdn.example.com/a.png", "data:,x", "logo.png"])
      expect(resolveServerUrl(url)).toBe(url);
  });

  test("leaves bundled assets, absolute and protocol-relative URLs alone", () => {
    holder.__AKAN_NATIVE__ = { platform: "macos", env: { PUBLIC_AKAN_SERVER_URL: "http://127.0.0.1:52345" } };
    onPage("app://localhost/en", { AKAN_PUBLIC_ENV: "main" });

    for (const url of [
      "/images/logo.png",
      "/apis/x",
      "https://cdn.example.com/a.png",
      "//cdn.example.com/a.png",
      "data:,x",
    ])
      expect(resolveServerUrl(url)).toBe(url);
  });

  test("a page on the server's own origin keeps the relative URL", () => {
    onPage("http://localhost:8282/en?csr=true", { AKAN_PUBLIC_ENV: "local" });
    expect(resolveServerUrl("/api/localFile/getBlob/a.png")).toBe("/api/localFile/getBlob/a.png");

    holder.__AKAN_NATIVE__ = { platform: "ios" };
    holder.__AKAN_NATIVE_DEV__ = { gateway: "http://localhost:52011" };
    onPage("app://localhost/en?csr=true", { AKAN_PUBLIC_ENV: "local" });
    expect(resolveServerUrl("/api/localFile/getBlob/a.png")).toBe("/api/localFile/getBlob/a.png");
  });

  test("a file stored under a development server's own address is found on the server the page talks to", () => {
    const stored = "http://localhost:8282/api/localFile/getBlob/a.png";
    holder.__AKAN_NATIVE__ = { platform: "macos", env: { PUBLIC_AKAN_SERVER_URL: "http://127.0.0.1:52345" } };
    onPage("app://localhost/en", { AKAN_PUBLIC_ENV: "main" });
    expect(resolveServerUrl(stored)).toBe("http://127.0.0.1:52345/api/localFile/getBlob/a.png");
    expect(resolveServerUrl("http://localhost:9000/bucket/a.png")).toBe("http://localhost:9000/bucket/a.png");

    delete holder.__AKAN_NATIVE__;
    onPage("http://192.168.0.4:9500/en", { AKAN_PUBLIC_ENV: "local", AKAN_PUBLIC_RENDER_ENV: "ssr" });
    expect(resolveServerUrl(stored)).toBe("/api/localFile/getBlob/a.png");
  });

  test("under the app's own API prefix a file is found there, one stored under /api as well", () => {
    const moved = "/backend/localFile/getBlob/a.png";
    const env = { AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_API_PREFIX: "/backend" };
    holder.__AKAN_NATIVE__ = { platform: "ios", env: { PUBLIC_AKAN_SERVER_URL: "https://hub.example" } };
    onPage("app://localhost/en", env);
    for (const url of [moved, "/api/localFile/getBlob/a.png"])
      expect(resolveServerUrl(url)).toBe(`https://hub.example${moved}`);
    expect(resolveServerUrl("/api/other")).toBe("/api/other");

    delete holder.__AKAN_NATIVE__;
    onPage("https://minimal.example.com/en", { ...env, AKAN_PUBLIC_RENDER_ENV: "ssr" });
    for (const url of [moved, "/api/localFile/getBlob/a.png"]) expect(resolveServerUrl(url)).toBe(moved);
  });

  test("an SSR render and the server keep the relative URL", () => {
    onPage("https://minimal.example.com/en", { AKAN_PUBLIC_ENV: "main", AKAN_PUBLIC_RENDER_ENV: "ssr" });
    expect(resolveServerUrl("/api/localFile/getBlob/a.png")).toBe("/api/localFile/getBlob/a.png");

    delete holder.window;
    resetEnvCache();
    expect(resolveServerUrl("/api/localFile/getBlob/a.png")).toBe("/api/localFile/getBlob/a.png");
  });
});
