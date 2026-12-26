// Desktop: the Dock menu on macOS, which the system asks the running app for, and the tasks of the jump list on Windows,
// which it keeps. Linux reads its list from the desktop entry, a fixed file, so a page adds nothing there.
import { AkanNativeError } from "../../../packages/core/src/index.ts";
import {
  listedShortcut,
  pageShortcut,
  SHORTCUT_ARGUMENT,
  shortcutTitle,
} from "../../../packages/core/src/shortcuts.ts";
import { defineDesktopPlugin, type DesktopContext } from "../../../packages/desktop/src/plugin.ts";
import { keepsForAccount } from "../../account/src/desktopAccount.ts";
import { desktopLanguage } from "../../device/src/desktopLanguage.ts";
import type { ShortcutsApi } from "./index.ts";
import { KeptShortcuts, shortcutRefusal } from "./keptShortcuts.ts";

export function createDesktopShortcuts(platform: NodeJS.Platform = process.platform) {
  let kept: KeptShortcuts | null = null;
  const own = (ctx: DesktopContext) => (kept ??= new KeptShortcuts(ctx.appLocalDataDir, ctx.dev));

  //? An app from an .msix is started by its package: a jump list that names its executable would leave the package out.
  const hasList = ({ app }: DesktopContext) =>
    platform === "darwin" || (platform === "win32" && app.packagedAs !== "msix");

  const show = async (ctx: DesktopContext) => {
    const language = await desktopLanguage(ctx, platform);
    await ctx.shell("shortcuts.set", {
      items: [
        ...ctx.shortcuts.map((entry) => ({ id: listedShortcut(entry.id), label: shortcutTitle(entry, language) })),
        ...own(ctx)
          .list()
          .map(({ id, title }) => ({ id: pageShortcut(id), label: title })),
      ],
      argument: SHORTCUT_ARGUMENT,
    });
  };
  const refresh = (ctx: DesktopContext) =>
    void show(ctx).catch((error: unknown) => console.error("[akan-native] cannot show the shortcuts", error));

  const pageOf = (ctx: DesktopContext, name: unknown) =>
    (
      ctx.shortcuts.find(({ id }) => listedShortcut(id) === name) ??
      own(ctx)
        .list()
        .find(({ id }) => pageShortcut(id) === name)
    )?.url ?? null;

  return defineDesktopPlugin<ShortcutsApi>({
    id: "shortcuts",
    setup(ctx) {
      ctx.onNativeEvent("shortcut", ({ shortcut }) => ctx.openPage(pageOf(ctx, shortcut)));
      if (!hasList(ctx)) return;
      keepsForAccount({
        left: () => ({}),
        forget() {
          try {
            own(ctx).set([]);
          } finally {
            refresh(ctx);
          }
        },
      });
      //? The shell takes a command once its window is there.
      const stop = ctx.onNativeEvent("pageLoad", () => {
        stop();
        refresh(ctx);
      });
    },
    methods: {
      async set(args, ctx) {
        if (!hasList(ctx))
          throw new AkanNativeError("UNSUPPORTED", "this app's icon has a fixed list: native.shortcuts alone fills it");
        const refused = shortcutRefusal(args?.shortcuts);
        if (refused) throw new AkanNativeError("INVALID_ARGS", refused);
        own(ctx).set(args.shortcuts);
        await show(ctx);
      },
    },
  });
}

export default createDesktopShortcuts();
