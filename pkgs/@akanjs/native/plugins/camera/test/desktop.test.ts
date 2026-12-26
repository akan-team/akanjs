import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAkanNativeError } from "../../../packages/core/src/index.ts";
import { installMockHost, type MockHost } from "../../../packages/core/src/testing.ts";
import { fakeHost } from "../../menu/test/fake-host.ts";
import { createDesktopCamera, photoName } from "../src/desktop.ts";
import { camera } from "../src/index.ts";

const JPEG = `data:image/jpeg;base64,${btoa("a photo")}`;
const home = () => mkdtempSync(join(tmpdir(), "akan-camera-"));
const save = (host: ReturnType<typeof fakeHost>, url: unknown) => host.call("saveToGallery", { url });

describe("camera plugin on the desktop", () => {
  test("a photo goes into the Pictures folder, each under a name of its own", async () => {
    const dir = home();
    const host = fakeHost(createDesktopCamera({ platform: "darwin", home: dir }));
    for (let i = 0; i < 3; i++) expect(await save(host, JPEG)).toMatchObject({ ok: true });
    const files = readdirSync(join(dir, "Pictures"));
    expect(files).toHaveLength(3);
    for (const file of files) {
      expect(file).toMatch(/^Test \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d( [23])?\.jpg$/);
      expect(readFileSync(join(dir, "Pictures", file), "utf8")).toBe("a photo");
    }
    expect(host.shell).toEqual([]);
  });

  test("Windows and Linux say where that folder is; a Linux desktop that names none has it at home", async () => {
    for (const platform of ["win32", "linux"] as const) {
      const [dir, moved] = [home(), join(home(), "moved")];
      expect(
        await save(
          fakeHost(createDesktopCamera({ platform, home: dir }), () => ({ path: moved })),
          JPEG,
        ),
      ).toMatchObject({ ok: true });
      expect(readdirSync(moved)).toHaveLength(1);
      expect(readdirSync(dir)).toEqual([]);
    }
    const dir = home();
    await save(
      fakeHost(createDesktopCamera({ platform: "linux", home: dir }), () => ({ path: null })),
      JPEG,
    );
    expect(readdirSync(join(dir, "Pictures"))).toHaveLength(1);
  });

  test("only a photo is written", async () => {
    const dir = home();
    const host = fakeHost(createDesktopCamera({ platform: "darwin", home: dir }));
    const refused = [
      undefined,
      "",
      "https://example.com/a.jpg",
      "file:///etc/hosts",
      "data:text/html;base64,PGI+",
      "data:image/../../x;base64,AAAA",
      "data:image/png;base64,***",
    ];
    for (const url of refused) expect(await save(host, url)).toMatchObject({ error: { code: "INVALID_ARGS" } });
    expect(readdirSync(dir)).toEqual([]);
  });

  test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
    "a folder the app may not write is PERMISSION_DENIED",
    async () => {
      const dir = home();
      mkdirSync(join(dir, "Pictures"));
      chmodSync(join(dir, "Pictures"), 0o500);
      const host = fakeHost(createDesktopCamera({ platform: "darwin", home: dir }));
      expect(await save(host, JPEG)).toMatchObject({ error: { code: "PERMISSION_DENIED" } });
    },
  );

  test("the name is one every file system takes", () => {
    const at = new Date(2026, 0, 2, 3, 4, 5);
    expect(photoName("Akan", at)).toBe("Akan 2026-01-02 03.04.05");
    expect(photoName('../A:B\\C/"D"\n', at)).toBe("A B C D 2026-01-02 03.04.05");
    expect(photoName("..", at)).toBe("Photo 2026-01-02 03.04.05");
  });

  test("the permission is the shell's", async () => {
    const host = fakeHost(createDesktopCamera(), (op) => ({ status: op === "camera.request" ? 3 : 0 }));
    expect(await host.call("checkPermission")).toMatchObject({ result: { camera: "prompt" } });
    expect(await host.call("requestPermission")).toMatchObject({ result: { camera: "granted" } });
    expect(host.shell.map((s) => s.op)).toEqual(["camera.status", "camera.status", "camera.request"]);
  });
});

describe("saveToGallery on the page", () => {
  let host: MockHost | null = null;
  const urls: string[] = [];
  afterEach(() => {
    host?.uninstall();
    host = null;
    for (const url of urls.splice(0)) URL.revokeObjectURL(url);
  });

  const page = (platform: "ios" | "macos" | "windows" | "linux") => {
    const seen: unknown[] = [];
    const web = platform === "ios" ? {} : { web: true as const };
    host = installMockHost({
      platform,
      plugins: { camera: { methods: { saveToGallery: (args) => void seen.push(args) }, ...web } },
    });
    return seen;
  };
  const photo = (type = "image/jpeg") => {
    const url = URL.createObjectURL(new Blob(["a photo"], { type }));
    urls.push(url);
    return url;
  };
  const code = (url: unknown) =>
    camera.saveToGallery({ url: url as string }).then(
      () => "saved",
      (error: unknown) => (isAkanNativeError(error) ? error.code : String(error)),
    );

  test("a desktop is sent the photo, a phone its URL", async () => {
    for (const platform of ["macos", "windows", "linux"] as const) {
      const seen = page(platform);
      await camera.saveToGallery({ url: photo() });
      expect(seen).toEqual([{ url: JPEG }]);
      host?.uninstall();
    }
    const seen = page("ios");
    await camera.saveToGallery({ url: "/__akan_native/file/a1.jpg" });
    expect(seen).toEqual([{ url: "/__akan_native/file/a1.jpg" }]);
  });

  test("a desktop is sent nothing but a photo of this app", async () => {
    const seen = page("macos");
    const revoked = URL.createObjectURL(new Blob(["x"], { type: "image/png" }));
    URL.revokeObjectURL(revoked);
    expect([await code("https://example.com/a.jpg"), await code(undefined), await code(photo("text/html"))]).toEqual([
      "INVALID_ARGS",
      "INVALID_ARGS",
      "INVALID_ARGS",
    ]);
    expect(await code(revoked)).toBe("NOT_FOUND");
    expect(seen).toEqual([]);
  });
});
