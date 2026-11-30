import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { pluginDecls } from "../../../packages/cli/src/lib/native-plugins.ts";
import { fakeHost } from "../../menu/test/fake-host.ts";
import manifest from "../native-plugin.json";
import desktop, { devIcon } from "../src/desktop.ts";

describe("tray plugin", () => {
  test("a dev build takes an icon path from the dev server, whose public/ files its bundle does not hold", async () => {
    const server = Bun.serve({
      port: 0,
      fetch: (req) =>
        new URL(req.url).pathname === "/tray.png"
          ? new Response(new Uint8Array([137, 80, 78, 71]), { headers: { "content-type": "image/png" } })
          : new URL(req.url).pathname === "/shell.png"
            ? new Response("<!doctype html>", { headers: { "content-type": "text/html;charset=utf-8" } })
            : new Response(null, { status: 404 }),
    });
    try {
      const registered: [string, string][] = [];
      const quitHooks: (() => void)[] = [];
      const ctx = {
        onQuit: (fn: () => void) => {
          quitHooks.push(fn);
          return () => {};
        },
        devServer: { url: `http://127.0.0.1:${server.port}`, startPath: "/en?csr=true" },
        registerFile: (path: string, mime: string) => {
          registered.push([path, mime]);
          return { url: "/__akan_native/file/abc.png", mime, size: 4 };
        },
      };
      expect(await devIcon("/tray.png", ctx)).toBe("/__akan_native/file/abc.png");
      expect(registered.map(([, mime]) => mime)).toEqual(["image/png"]);
      expect(await Bun.file(registered[0]?.[0] ?? "").bytes()).toEqual(new Uint8Array([137, 80, 78, 71]));
      expect(await devIcon("/missing.png", ctx)).toBe("/missing.png");
      expect(await devIcon("/shell.png", ctx)).toBe("/shell.png");
      expect(await devIcon("/__akan_native/file/x.png", ctx)).toBe("/__akan_native/file/x.png");
      expect(await devIcon(null, ctx)).toBe(null);
      expect(await devIcon("/tray.png", { ...ctx, devServer: null })).toBe("/tray.png");
      expect(registered).toHaveLength(1);
      expect(quitHooks).toHaveLength(1);
      for (const hook of quitHooks) hook();
      expect(existsSync(registered[0]?.[0] ?? "")).toBe(false);
    } finally {
      server.stop(true);
    }
  });

  test("desktop only", () => {
    const plugin = { spec: "tray", dir: `${import.meta.dir}/..`, manifest: manifest as never };
    expect(pluginDecls([plugin], "android")).toEqual({});
    expect(pluginDecls([plugin], "macos")).toEqual({
      tray: { methods: manifest.methods, events: ["click", "menuClick"] },
    });
  });

  test("create names trays; setters send only their fields", async () => {
    const host = fakeHost(desktop, (_op, args) => ({ id: args?.id }));
    expect(await host.call("create", { icon: "/tray.png", iconAsTemplate: true, tooltip: "Hi" })).toMatchObject({
      ok: true,
      result: { id: "tray-1" },
    });
    await host.call("create", { id: "main", title: "M", menu: [{ id: "quit", role: "quit" }] });
    await host.call("setTitle", { id: "main", title: "N" });
    await host.call("setIcon", { id: "main", icon: null });
    await host.call("setMenu", { id: "main", menu: null });
    await host.call("trigger", { id: "main", button: "right" });
    await host.call("remove", { id: "main" });
    expect(host.shell.map((c): [string, Record<string, unknown>] => [c.op, { ...c.args, window: undefined }])).toEqual([
      ["tray.create", { icon: "/tray.png", iconAsTemplate: true, tooltip: "Hi", id: "tray-1", window: undefined }],
      ["tray.create", { title: "M", menu: [{ id: "quit", role: "quit" }], id: "main", window: undefined }],
      ["tray.update", { title: "N", id: "main", window: undefined }],
      ["tray.update", { icon: null, id: "main", window: undefined }],
      ["tray.update", { menu: null, id: "main", window: undefined }],
      ["tray.trigger", { id: "main", button: "right", window: undefined }],
      ["tray.remove", { id: "main", window: undefined }],
    ]);
  });

  test("bad arguments", async () => {
    const host = fakeHost(desktop);
    for (const args of [{ id: "" }, { id: 3 }, { icon: 7 }, { menu: "x" }, { title: 1 }, { menuOnLeftClick: "yes" }]) {
      expect(await host.call(args.id === undefined ? "create" : "update", args)).toMatchObject({
        ok: false,
        error: { code: "INVALID_ARGS" },
      });
    }
    expect(await host.call("trigger", { id: "a", button: "middle" })).toMatchObject({
      ok: false,
      error: { code: "INVALID_ARGS" },
    });
    expect(host.shell).toEqual([]);
  });

  test("clicks and menu choices go to the focused window", async () => {
    const host = fakeHost(desktop);
    await host.call("$listen", { event: "click" }, 1);
    await host.call("$listen", { event: "menuClick" }, 1);
    host.fire("tray", { event: "click", tray: "main", button: "right" });
    host.fire("tray", { event: "menuClick", tray: "main", item: "quit" });
    expect(host.emitted).toEqual([
      { event: "click", data: { id: "main", button: "right" }, windows: [1] },
      { event: "menuClick", data: { id: "main", item: "quit" }, windows: [1] },
    ]);
  });
});
