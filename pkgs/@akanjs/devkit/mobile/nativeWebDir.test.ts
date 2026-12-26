import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { AkanNativeTarget } from "../akanConfig";
import { tempDirs } from "../test/testHelpers";
import { NativeWebDir } from "./nativeWebDir";
import { WebOnlyFiles } from "./webOnlyFiles";

const makeTempRoot = tempDirs("akan-native-web-");

const target: AkanNativeTarget = {
  name: "admin",
  basePath: "/admin/",
  indexPath: "/home",
  appName: "Portal",
  appId: "com.portal.admin",
  version: "1.0.0",
  buildNum: 1,
};

const write = async (file: string, content: string) => {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
};

describe("NativeWebDir", () => {
  test("injects the target global once, first in <head>, even when the inlined bundle names it", () => {
    const bundle = '<script type="module">if(!window.__AKAN_MOBILE_TARGET__)boot("</head>")</script>';
    const html = NativeWebDir.injectTarget(`<html><HEAD lang="en">${bundle}</head><body></body></html>`, target);

    expect(html).toBe(
      `<html><HEAD lang="en">\n<script>window.__AKAN_MOBILE_TARGET__={"name":"admin","basePath":"admin","indexPath":"/home"};</script>${bundle}</head><body></body></html>`,
    );
    expect(NativeWebDir.injectTarget(html, target)).toBe(html);
  });

  test("writes the servers the page may switch to into the target global, and nothing when there are none", () => {
    const html = NativeWebDir.injectTarget("<html><head></head></html>", target, ["https://*.hub.example"]);
    expect(html).toContain(
      `window.__AKAN_MOBILE_TARGET__={"name":"admin","basePath":"admin","indexPath":"/home","allowedServerOrigins":["https://*.hub.example"]};`,
    );
    expect(NativeWebDir.injectTarget("<html><head></head></html>", target, [])).not.toContain("allowedServerOrigins");
  });

  test("names the page for what other apps send", () => {
    const incoming = { page: "/incoming", share: { text: true } };
    expect(NativeWebDir.injectTarget("<html><head></head></html>", { ...target, incoming })).toContain(
      `"indexPath":"/home","incomingPage":"/incoming"};`,
    );
  });

  test("puts the page of background.ts beside the app's own, with the same target", async () => {
    const root = await makeTempRoot();
    await write(path.join(root, "dist/csr/admin.html"), "<html><head></head><body>app</body></html>");
    await write(path.join(root, "dist/background/background.html"), "<html><head></head><body>away</body></html>");
    await write(path.join(root, "dist/background/background.json"), '{"handlers":["push"]}');
    const web = new NativeWebDir(path.join(root, "web"));
    const backgroundDir = path.join(root, "dist/background");

    const files = await web.assemble(target, { html: path.join(root, "dist/csr/admin.html"), backgroundDir });

    expect(files).toEqual(["_akan/background.html", "_akan/background.json", "index.html"]);
    const page = await Bun.file(path.join(root, "web/_akan/background.html")).text();
    expect(page).toContain('window.__AKAN_MOBILE_TARGET__={"name":"admin"');
  });

  test("assembles the page, the pruned public folder and the fonts, from scratch every time", async () => {
    const root = await makeTempRoot();
    await write(path.join(root, "dist/csr/admin.html"), "<html><head></head><body>app</body></html>");
    await write(path.join(root, "dist/public/images/logo.png"), "png");
    await write(path.join(root, "dist/public/index.html"), "stale page from public");
    await write(path.join(root, "dist/.akan/artifact/fonts/pretendard/400.woff2"), "font");
    const web = new NativeWebDir(path.join(root, "web"));
    await write(path.join(root, "web/leftover.txt"), "from the last build");

    const files = await web.assemble(target, {
      html: path.join(root, "dist/csr/admin.html"),
      publicDir: path.join(root, "dist/public"),
      fontsDir: path.join(root, "dist/.akan/artifact/fonts"),
    });

    expect(files).toEqual(["_akan/fonts/pretendard/400.woff2", "images/logo.png", "index.html"]);
    expect(await Bun.file(path.join(root, "web/index.html")).text()).toContain("window.__AKAN_MOBILE_TARGET__");
  });

  test("takes the files the page's inlined stylesheet names, and no stylesheet", async () => {
    const root = await makeTempRoot();
    const html = "<html><head><style>.a{background:url(/_akan/styles/layers-abc.png)}</style></head></html>";
    await write(path.join(root, "index.html"), html);
    for (const file of ["layers-abc.png", "other-abc.png", "root-abc.css"])
      await write(path.join(root, "styles", file), file);

    const files = await new NativeWebDir(path.join(root, "web")).assemble(target, {
      html: path.join(root, "index.html"),
      stylesDir: path.join(root, "styles"),
    });

    expect(files).toEqual(["_akan/styles/layers-abc.png", "index.html"]);
  });

  test("leaves out the public files and folders kept to the web, and nothing whose name only begins like one", async () => {
    const root = await makeTempRoot();
    const publicDir = path.join(root, "dist/public");
    await write(path.join(root, "index.html"), "<html><head></head></html>");
    for (const file of [
      "downloads/setup.dmg",
      "downloads/old/setup.dmg",
      "downloads.png",
      "libs/social/skills/a/SKILL.md",
      "libs/social/logo.png",
      "press/kit.zip",
      "press/photo.png",
    ])
      await write(path.join(publicDir, file), file);

    const files = await new NativeWebDir(path.join(root, "web")).assemble(target, {
      html: path.join(root, "index.html"),
      publicDir,
      webOnly: new WebOnlyFiles(["downloads", "libs/social/skills", "press/*.zip"]),
    });

    expect(files).toEqual(["downloads.png", "index.html", "libs/social/logo.png", "press/photo.png"]);
    expect(await Bun.file(path.join(publicDir, "downloads/setup.dmg")).exists()).toBe(true);
  });

  test("takes the chunks the page reaches, and leaves another page's", async () => {
    const root = await makeTempRoot();
    const chunk = (name: string) => path.join(root, "dist/csr/_akan/csr", name);
    await write(
      path.join(root, "dist/csr/admin.html"),
      '<html><head><script type="module" src="./_akan/csr/aaaa1111.js"></script></head></html>',
    );
    await write(chunk("aaaa1111.js"), 'import{a}from"./bbbb2222.js";a(()=>import("./cccc3333.js"));');
    await write(chunk("bbbb2222.js"), "export const a=(load)=>load;");
    await write(chunk("cccc3333.js"), 'export default "./dddd4444.js is a name no file has";');
    await write(chunk("eeee5555.js"), "export default 'the shop page';");

    const files = await new NativeWebDir(path.join(root, "web")).assemble(target, {
      html: path.join(root, "dist/csr/admin.html"),
    });

    expect(files).toEqual(["_akan/csr/aaaa1111.js", "_akan/csr/bbbb2222.js", "_akan/csr/cccc3333.js", "index.html"]);
  });

  test("builds without a public folder or fonts", async () => {
    const root = await makeTempRoot();
    await write(path.join(root, "index.html"), "<html><head></head></html>");

    const files = await new NativeWebDir(path.join(root, "web")).assemble(target, {
      html: path.join(root, "index.html"),
      publicDir: path.join(root, "missing-public"),
    });

    expect(files).toEqual(["index.html"]);
  });

  test("refuses a missing bundle and a public folder that takes the runtime's reserved path", async () => {
    const root = await makeTempRoot();
    const web = new NativeWebDir(path.join(root, "web"));
    await expect(web.assemble(target, { html: path.join(root, "none.html") })).rejects.toThrow(
      "CSR html for native target 'admin' not found",
    );

    await write(path.join(root, "index.html"), "<html><head></head></html>");
    await write(path.join(root, "public/__akan_native/x.js"), "x");
    await expect(
      web.assemble(target, { html: path.join(root, "index.html"), publicDir: path.join(root, "public") }),
    ).rejects.toThrow("public/__akan_native is reserved for the native runtime");
  });
});
