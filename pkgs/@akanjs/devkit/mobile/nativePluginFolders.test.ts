import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { App } from "../command";
import { tempDirs } from "../test/testHelpers";
import { NativePluginFolders } from "./nativePluginFolders";

const makeTempRoot = tempDirs("akan-native-plugin-folders-");

const writePlugin = async (root: string, folder: string, id: unknown = folder, extra: object = {}) => {
  const dir = path.join(root, "native", folder);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "native-plugin.json"), JSON.stringify({ id, apiVersion: 1, methods: [], ...extra }));
  return dir;
};

const fakeApp = (root: string, libs: string[]) =>
  ({
    name: "board",
    cwdPath: path.join(root, "apps", "board"),
    workspace: { workspaceRoot: root },
    getScanInfo: () => ({ getLibs: () => libs }),
  }) as unknown as App;

describe("NativePluginFolders", () => {
  test("finds each plugin folder in native/, by name", async () => {
    const root = await makeTempRoot();
    const kiosk = await writePlugin(root, "kiosk");
    const audio = await writePlugin(root, "audio-output");
    await writeFile(path.join(root, "native", "README.md"), "notes");

    expect(await NativePluginFolders.in(root, "apps/board")).toEqual([
      { id: "audio-output", dir: audio, owner: "apps/board" },
      { id: "kiosk", dir: kiosk, owner: "apps/board" },
    ]);
  });

  test("answers nothing for an app with no native folder", async () => {
    expect(await NativePluginFolders.in(await makeTempRoot(), "apps/board")).toEqual([]);
  });

  test("refuses a folder without a manifest, or one named apart from its id", async () => {
    const root = await makeTempRoot();
    await mkdir(path.join(root, "native", "helpers"), { recursive: true });
    await expect(NativePluginFolders.in(root, "apps/board")).rejects.toThrow(
      "apps/board/native/helpers has no native-plugin.json",
    );

    const other = await makeTempRoot();
    await writePlugin(other, "kiosk-tools", "kiosk");
    await expect(NativePluginFolders.in(other, "libs/kiosk")).rejects.toThrow(
      'libs/kiosk/native/kiosk-tools/native-plugin.json has id "kiosk"; name the folder after its id.',
    );
  });

  test("the app's own plugin wins an id, and two libs may not both hold one", () => {
    const app = { id: "kiosk", dir: "/w/apps/board/native/kiosk", owner: "apps/board" };
    const libKiosk = { id: "kiosk", dir: "/w/libs/signage/native/kiosk", owner: "libs/signage" };
    const libAudio = { id: "audio", dir: "/w/libs/signage/native/audio", owner: "libs/signage" };

    expect(NativePluginFolders.select([app], [libKiosk, libAudio])).toEqual([app, libAudio]);
    expect(() =>
      NativePluginFolders.select(
        [],
        [libKiosk, { ...libKiosk, dir: "/w/libs/venue/native/kiosk", owner: "libs/venue" }],
      ),
    ).toThrow('libs/signage and libs/venue both hold native plugin "kiosk"; give the app its own native/kiosk');
  });

  test("says which libraries an app would take on, and how", () => {
    const login = { id: "login", dir: "/w/libs/account/native/login", owner: "libs/account" };
    const libraries = ["org.example:login:1.0"];
    expect(NativePluginFolders.leftOut({ ...login, platform: "ios", libraries })).toContain("left out of the iOS app");
    expect(NativePluginFolders.leftOut({ ...login, platform: "android", libraries })).toBe(
      'The plugin "login" of libs/account is left out of the Android app: it brings org.example:login:1.0. Name it in native.plugins to ship it.',
    );
  });

  test("a lib's iOS extension waits for the app to name it, and the app's own ships by itself", async () => {
    const root = await makeTempRoot();
    const ios = { extensions: [{ name: "Preview", suffix: "preview" }] };
    const own = await writePlugin(path.join(root, "apps", "board"), "cards", "cards", { ios });
    const brought = await writePlugin(path.join(root, "libs", "signage"), "posters", "posters", { ios });
    const app = fakeApp(root, ["signage"]);
    const folders = await NativePluginFolders.of(app);
    const shipped = async (platform: "ios" | "android", named: string[] = []) => {
      const { shipped, unnamed } = await NativePluginFolders.forPlatform(app, platform, folders, named, () => []);
      return {
        dirs: shipped.map(({ dir }) => dir),
        left: unnamed.map((plugin) => NativePluginFolders.leftOut(plugin)),
      };
    };
    expect(await shipped("ios")).toEqual({
      dirs: [own],
      left: [
        'The plugin "posters" of libs/signage is left out of the iOS app: it brings the extension Preview. Name it in native.plugins to ship it.',
      ],
    });
    expect(await shipped("ios", ["posters"])).toEqual({ dirs: [own, brought], left: [] });
    expect(await shipped("android")).toEqual({ dirs: [own, brought], left: [] });
  });

  test("a lib's plugin takes the place it is planned for, and only in the apps that use the lib", async () => {
    const root = await makeTempRoot();
    const dir = await writePlugin(path.join(root, "libs", "account"), "login");
    const planned = { id: "login", dir, owner: "libs/account", android: { maven: ["org.example:login:1.0"] } };
    expect(await NativePluginFolders.of(fakeApp(root, ["account"]), planned)).toEqual([planned]);
    expect(await NativePluginFolders.of(fakeApp(root, ["signage"]), planned)).toEqual([]);

    await writePlugin(path.join(root, "libs", "venue"), "login");
    await expect(NativePluginFolders.of(fakeApp(root, ["account", "venue"]), planned)).rejects.toThrow(
      'both hold native plugin "login"',
    );
  });

  test("an app ships its own plugins and those of the libs it depends on, not of other libs", async () => {
    const root = await makeTempRoot();
    const own = await writePlugin(path.join(root, "apps", "board"), "kiosk");
    const used = await writePlugin(path.join(root, "libs", "signage"), "audio");
    await writePlugin(path.join(root, "libs", "unused"), "camera-rig");

    expect(await NativePluginFolders.of(fakeApp(root, ["signage"]))).toEqual([
      { id: "kiosk", dir: own, owner: "apps/board" },
      { id: "audio", dir: used, owner: "libs/signage" },
    ]);
  });
});
