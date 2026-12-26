import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  claimForPackage,
  desktopEntry,
  desktopExec,
  INSTALLED_MARKER,
  linkArguments,
  packageEntry,
  registerDeepLinks,
  withDefaults,
} from "../src/deeplinks.ts";

const app = { id: "com.akanjs.sample", name: "Akan Native Sample" };

// An XDG folder counts only as a "/" path, which a temp folder on Windows is not.
const xdgTest = test.skipIf(process.platform === "win32");

describe("deep links on Windows and Linux (D6)", () => {
  test("only a single argument of an app scheme is a link", () => {
    expect(linkArguments(["akansample://auth?code=1"], ["akansample"])).toEqual(["akansample://auth?code=1"]);
    expect(linkArguments(["AkanSample:x"], ["akansample"])).toEqual(["AkanSample:x"]);
    expect(linkArguments(["https://example.com"], ["akansample"])).toEqual([]);
    expect(linkArguments(["akansample://a", "--flag"], ["akansample"])).toEqual([]);
    expect(linkArguments([], ["akansample"])).toEqual([]);
    expect(linkArguments(["C:\\\\file.txt"], ["c"])).toEqual(["C:\\\\file.txt"]); // a drive letter is only a link if "c" is an app scheme
  });

  test("desktop entry: quoted Exec, x-scheme-handler MIME types, hidden", () => {
    expect(desktopExec('/opt/my "app"/run$1')).toBe('"/opt/my \\\\"app\\\\"/run\\\\$1" %u');
    expect(desktopExec("/opt/100%\\e")).toBe('"/opt/100%%\\\\\\\\e" %u');
    const entry = desktopEntry("Akan Native Sample", "/opt/akan-native/akan-native-sample", ["akansample", "akan2"]);
    expect(entry).toContain('Exec="/opt/akan-native/akan-native-sample" %u\n');
    expect(entry).toContain("MimeType=x-scheme-handler/akansample;x-scheme-handler/akan2;\n");
    expect(entry).toContain("NoDisplay=true\n");
    expect(entry).not.toContain("StartupWMClass");
    const named = desktopEntry("Akan Native Sample", "/opt/s", ["akansample"], { id: "com.akanjs.sample", icon: true });
    expect(named).toContain("Icon=com.akanjs.sample\nStartupWMClass=com.akanjs.sample\n");
    expect(desktopEntry("S", "/opt/s", ["akansample"], { id: "com.akanjs.sample" })).not.toContain("Icon=");
  });

  test("mimeapps.list: sets the defaults, keeps everything else", () => {
    expect(withDefaults("", "a.desktop", ["x"])).toBe("[Default Applications]\nx-scheme-handler/x=a.desktop;\n");
    const list =
      "[Added Associations]\ntext/plain=gedit.desktop;\n\n[Default Applications]\nx-scheme-handler/x=old.desktop;\ntext/html=firefox.desktop;\n";
    expect(withDefaults(list, "a.desktop", ["x", "y"])).toBe(
      "[Added Associations]\ntext/plain=gedit.desktop;\n\n[Default Applications]\nx-scheme-handler/x=a.desktop;\ntext/html=firefox.desktop;\nx-scheme-handler/y=a.desktop;\n",
    );
    expect(withDefaults("[Default Applications]\n[Other]\nk=v\n", "a.desktop", ["x"])).toBe(
      "[Default Applications]\nx-scheme-handler/x=a.desktop;\n[Other]\nk=v\n",
    );
  });

  xdgTest("Linux: writes the entry and the default once", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-links-"));
    const runs: string[][] = [];
    const run = async (argv: string[]) => {
      runs.push(argv);
      return { code: 0, stdout: "" };
    };
    const env = { XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config") };
    mkdirSync(env.XDG_CONFIG_HOME);
    writeFileSync(join(env.XDG_CONFIG_HOME, "mimeapps.list"), "[Default Applications]\ntext/html=firefox.desktop;\n");
    await registerDeepLinks(app, ["akansample"], {
      platform: "linux",
      exe: "/opt/akan-native-sample/akan-native-sample",
      env,
      home,
      run,
    });
    expect(readFileSync(join(env.XDG_DATA_HOME, "applications", "com.akanjs.sample.desktop"), "utf8")).toContain(
      "x-scheme-handler/akansample;",
    );
    expect(readFileSync(join(env.XDG_CONFIG_HOME, "mimeapps.list"), "utf8")).toBe(
      "[Default Applications]\ntext/html=firefox.desktop;\nx-scheme-handler/akansample=com.akanjs.sample.desktop;\n",
    );
    expect(runs).toEqual([["update-desktop-database", join(env.XDG_DATA_HOME, "applications")]]);
    await registerDeepLinks(app, ["akansample"], {
      platform: "linux",
      exe: "/opt/akan-native-sample/akan-native-sample",
      env,
      home,
      run,
    });
    expect(runs).toHaveLength(1); // unchanged: nothing rewritten
  });

  xdgTest("Linux: an AppImage's entry starts the AppImage, not its mount point, and shows the app's icon", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-links-"));
    const run = async () => ({ code: 0, stdout: "" });
    const env = {
      XDG_DATA_HOME: join(home, "data"),
      XDG_CONFIG_HOME: join(home, "config"),
      APPIMAGE: "/home/u/Sample.AppImage",
      APPDIR: dirname(process.execPath),
    };
    const icon = join(home, "icon.png");
    writeFileSync(icon, "png");
    await registerDeepLinks(app, ["akansample"], { platform: "linux", env, home, run, icon });
    const entry = readFileSync(join(env.XDG_DATA_HOME, "applications", "com.akanjs.sample.desktop"), "utf8");
    expect(entry).toContain('Exec="/home/u/Sample.AppImage" %u\n');
    expect(entry).toContain("Icon=com.akanjs.sample\n");
    expect(
      readFileSync(join(env.XDG_DATA_HOME, "icons", "hicolor", "256x256", "apps", "com.akanjs.sample.png"), "utf8"),
    ).toBe("png");
  });

  xdgTest("Linux: an app another AppImage started registers itself, not that AppImage", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-links-"));
    const run = async () => ({ code: 0, stdout: "" });
    const env = {
      XDG_DATA_HOME: join(home, "data"),
      XDG_CONFIG_HOME: join(home, "config"),
      APPIMAGE: "/opt/Editor.AppImage",
      APPDIR: "/tmp/.mount_Editor1",
    };
    await registerDeepLinks(app, ["akansample"], { platform: "linux", env, home, run });
    const entry = readFileSync(join(env.XDG_DATA_HOME, "applications", "com.akanjs.sample.desktop"), "utf8");
    expect(entry).not.toContain("Editor.AppImage");
    expect(entry).toContain(process.execPath);
  });

  xdgTest("Linux: the launcher entry install.sh made stays visible, with its marker and its category", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-links-"));
    const runs: string[][] = [];
    const run = async (argv: string[]) => {
      runs.push(argv);
      return { code: 0, stdout: "" };
    };
    const env = { XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config") };
    const file = join(env.XDG_DATA_HOME, "applications", "com.akanjs.sample.desktop");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      [
        "[Desktop Entry]",
        "Type=Application",
        "Name=Akan Native Sample",
        'Exec="/home/u/.local/opt/com.akanjs.sample/sample/sample" %u',
        "Icon=com.akanjs.sample",
        "StartupWMClass=com.akanjs.sample",
        "Terminal=false",
        "Categories=Network;Chat;",
        INSTALLED_MARKER,
        "",
      ].join("\n"),
    );
    const icon = join(home, "icon.png");
    writeFileSync(icon, "png");
    const options = { platform: "linux" as const, exe: "/home/u/Sample.AppImage", env, home, run, icon };
    await registerDeepLinks(app, ["akansample"], options);
    expect(readFileSync(file, "utf8")).toBe(
      [
        "[Desktop Entry]",
        "Type=Application",
        "Name=Akan Native Sample",
        'Exec="/home/u/Sample.AppImage" %u',
        "Icon=com.akanjs.sample",
        "StartupWMClass=com.akanjs.sample",
        "Terminal=false",
        "Categories=Network;Chat;",
        "MimeType=x-scheme-handler/akansample;",
        "X-AkanNative-Installed=true",
        "",
      ].join("\n"),
    );
    expect(readFileSync(join(env.XDG_CONFIG_HOME, "mimeapps.list"), "utf8")).toContain(
      "x-scheme-handler/akansample=com.akanjs.sample.desktop;",
    );
    await registerDeepLinks(app, ["akansample"], options);
    expect(runs).toHaveLength(1);

    writeFileSync(file, `[Desktop Entry]\n${INSTALLED_MARKER}\n`);
    await registerDeepLinks(app, ["akansample"], options);
    expect(readFileSync(file, "utf8")).toContain("Terminal=false\nCategories=Utility;\nMimeType=");
  });

  xdgTest("Linux: an entry without install.sh's marker is written hidden, as one that was not there", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-links-"));
    const run = async () => ({ code: 0, stdout: "" });
    const env = { XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config") };
    const file = join(env.XDG_DATA_HOME, "applications", "com.akanjs.sample.desktop");
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      '[Desktop Entry]\nType=Application\nName=Sample\nExec="/opt/s" %u\nCategories=Network;\nX-AkanNative-Installed=false\n',
    );
    await registerDeepLinks(app, ["akansample"], { platform: "linux", exe: "/opt/s", env, home, run });
    expect(readFileSync(file, "utf8")).toBe(desktopEntry(app.name, "/opt/s", ["akansample"], { id: app.id }));
    expect(readFileSync(file, "utf8")).toBe(
      [
        "[Desktop Entry]",
        "Type=Application",
        "Name=Akan Native Sample",
        'Exec="/opt/s" %u',
        "StartupWMClass=com.akanjs.sample",
        "Terminal=false",
        "NoDisplay=true",
        "MimeType=x-scheme-handler/akansample;",
        "",
      ].join("\n"),
    );
  });

  xdgTest("Linux: a changed icon makes its theme folder newer, which is what a running desktop looks at", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-links-"));
    const run = async () => ({ code: 0, stdout: "" });
    const env = { XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config") };
    const theme = join(env.XDG_DATA_HOME, "icons", "hicolor");
    const icon = join(home, "icon.png");
    const register = async (bytes: string) => {
      writeFileSync(icon, bytes);
      await registerDeepLinks(app, ["akansample"], { platform: "linux", exe: "/opt/s", env, home, run, icon });
    };
    await register("orange");
    const installedAt = new Date("2026-01-01T00:00:00Z");
    utimesSync(theme, installedAt, installedAt);
    await register("orange");
    expect(statSync(theme).mtime).toEqual(installedAt);
    await register("green");
    expect(statSync(theme).mtime.getTime()).toBeGreaterThan(installedAt.getTime());
    expect(readFileSync(join(theme, "256x256", "apps", "com.akanjs.sample.png"), "utf8")).toBe("green");
  });

  xdgTest(
    "Linux: an app without schemes brings the entry install.sh made for it up to date, and no other",
    async () => {
      const home = mkdtempSync(join(tmpdir(), "akan-native-links-"));
      const runs: string[][] = [];
      const run = async (argv: string[]) => {
        runs.push(argv);
        return { code: 0, stdout: "" };
      };
      const env = { XDG_DATA_HOME: join(home, "data"), XDG_CONFIG_HOME: join(home, "config") };
      const file = join(env.XDG_DATA_HOME, "applications", "com.akanjs.sample.desktop");
      const installedIcon = join(env.XDG_DATA_HOME, "icons", "hicolor", "256x256", "apps", "com.akanjs.sample.png");
      const icon = join(home, "icon.png");
      writeFileSync(icon, "green");
      const exe = "/home/u/.local/opt/com.akanjs.sample/sample/sample";
      const entryOf = (name: string, extra: string[] = []) =>
        [
          "[Desktop Entry]",
          "Type=Application",
          `Name=${name}`,
          `Exec="${exe}" %u`,
          "Icon=com.akanjs.sample",
          "StartupWMClass=com.akanjs.sample",
          "Terminal=false",
          "Categories=Utility;",
          ...extra,
          "",
        ].join("\n");
      const register = (at: string) => registerDeepLinks(app, [], { platform: "linux", exe: at, env, home, run, icon });

      await register(exe);
      expect(existsSync(env.XDG_DATA_HOME)).toBe(false);

      mkdirSync(dirname(file), { recursive: true });
      for (const [entry, at] of [
        [entryOf("Own Entry"), exe],
        [entryOf("Installed Elsewhere", [INSTALLED_MARKER]), "/home/u/Sample.AppImage"],
      ] as const) {
        writeFileSync(file, entry);
        await register(at);
        expect(readFileSync(file, "utf8")).toBe(entry);
        expect(existsSync(installedIcon)).toBe(false);
      }

      writeFileSync(file, entryOf("Name Before The Update", [INSTALLED_MARKER]));
      await register(exe);
      expect(readFileSync(file, "utf8")).toBe(entryOf(app.name, [INSTALLED_MARKER]));
      expect(readFileSync(installedIcon, "utf8")).toBe("green");
      expect(existsSync(env.XDG_CONFIG_HOME)).toBe(false);
      expect(runs).toEqual([["update-desktop-database", dirname(file)]]);
    },
  );

  xdgTest("Linux: a package takes the links back from an AppImage that ran before it", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-links-"));
    const runs: string[][] = [];
    const run = async (argv: string[]) => {
      runs.push(argv);
      return { code: 0, stdout: "" };
    };
    const icon = join(home, "icon.png");
    writeFileSync(icon, "old");
    const appImage = { platform: "linux" as const, exe: "/home/x/Downloads/sample.AppImage", env: {}, home, run, icon };
    await registerDeepLinks(app, ["akansample"], appImage);
    const applications = join(home, ".local/share/applications");
    const left = join(applications, `${app.id}.desktop`);
    const leftIcon = join(home, `.local/share/icons/hicolor/256x256/apps/${app.id}.png`);
    const defaults = join(home, ".config/mimeapps.list");
    writeFileSync(defaults, `${readFileSync(defaults, "utf8")}text/html=firefox.desktop;\n`);
    expect([existsSync(left), existsSync(leftIcon)]).toEqual([true, true]);
    //? A desktop takes the entry in the person's folder over a package's of the same name.
    expect(join(applications, packageEntry(app.id))).not.toBe(left);

    const packaged = { platform: "linux" as const, env: {}, home, run };
    await claimForPackage(app.id, ["akansample"], packaged);
    expect([existsSync(left), existsSync(leftIcon)]).toEqual([false, false]);
    expect(readFileSync(defaults, "utf8")).toBe(
      `[Default Applications]\nx-scheme-handler/akansample=${packageEntry(app.id)};\ntext/html=firefox.desktop;\n`,
    );
    expect(runs.at(-1)).toEqual(["update-desktop-database", applications]);

    writeFileSync(defaults, "[Default Applications]\nx-scheme-handler/akansample=other.desktop;\n");
    runs.length = 0;
    await claimForPackage(app.id, ["akansample"], packaged);
    expect(readFileSync(defaults, "utf8")).toContain("x-scheme-handler/akansample=other.desktop;");
    expect(runs).toEqual([]);
  });

  xdgTest("Linux: a package leaves the entry of an app install.sh installed", async () => {
    const home = mkdtempSync(join(tmpdir(), "akan-native-links-"));
    const entry = join(home, ".local/share/applications", `${app.id}.desktop`);
    mkdirSync(dirname(entry), { recursive: true });
    const installed = desktopEntry(app.name, "/home/x/.local/opt/s", ["akansample"], {
      id: app.id,
      categories: "Utility;",
    });
    writeFileSync(entry, installed);
    const run = async () => ({ code: 0, stdout: "" });
    await claimForPackage(app.id, ["akansample"], { platform: "linux", env: {}, home, run });
    expect(readFileSync(entry, "utf8")).toBe(installed);
  });

  test("Windows: HKCU\\Software\\Classes keys, skipped when the command is already ours", async () => {
    const runs: string[][] = [];
    let registered = false;
    const run = async (argv: string[]) => {
      runs.push(argv);
      if (argv[1] === "query")
        return registered
          ? {
              code: 0,
              stdout:
                '\r\nHKEY_CURRENT_USER\\Software\\Classes\\akansample\\shell\\open\\command\r\n    (Default)    REG_SZ    "C:\\Apps\\Akan Native Sample\\akan-native-sample.exe" "%1"\r\n\r\n',
            }
          : { code: 1, stdout: "" };
      return { code: 0, stdout: "" };
    };
    const exe = "C:\\Apps\\Akan Native Sample\\akan-native-sample.exe";
    await registerDeepLinks(app, ["akansample"], { platform: "win32", exe, run });
    expect(runs.filter((r) => r[1] === "add")).toEqual([
      [
        "reg.exe",
        "add",
        "HKCU\\Software\\Classes\\akansample",
        "/ve",
        "/t",
        "REG_SZ",
        "/d",
        "URL:Akan Native Sample",
        "/f",
      ],
      ["reg.exe", "add", "HKCU\\Software\\Classes\\akansample", "/v", "URL Protocol", "/t", "REG_SZ", "/d", "", "/f"],
      [
        "reg.exe",
        "add",
        "HKCU\\Software\\Classes\\akansample\\DefaultIcon",
        "/ve",
        "/t",
        "REG_SZ",
        "/d",
        `${exe},0`,
        "/f",
      ],
      [
        "reg.exe",
        "add",
        "HKCU\\Software\\Classes\\akansample\\shell\\open\\command",
        "/ve",
        "/t",
        "REG_SZ",
        "/d",
        `"${exe}" "%1"`,
        "/f",
      ],
    ]);
    registered = true;
    runs.length = 0;
    await registerDeepLinks(app, ["akansample"], { platform: "win32", exe, run });
    expect(runs.map((r) => r[1])).toEqual(["query"]);
  });

  test("nothing to do on macOS or without schemes", async () => {
    const run = async () => {
      throw new Error("must not run");
    };
    await registerDeepLinks(app, ["akansample"], { platform: "darwin", run });
    await registerDeepLinks(app, [], { platform: "linux", run });
  });
});
