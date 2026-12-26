import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { listedShortcut } from "../../../core/src/shortcuts.ts";
import type { ShortcutConfig } from "../config.ts";
import { androidStringText } from "./android-widgets.ts";
import { readPng } from "./icons.ts";
import { contain } from "./image.ts";
import { encodePng } from "./png.ts";
import { shortcutTitleIn } from "./shortcuts.ts";
import { escapeXml } from "./xml.ts";

/** The folder of a language's strings: `values-ko`, and `values-b+zh+Hant` for one with a script or a region. */
const valuesFolder = (locale: string) =>
  /^[a-z]{2}$/.test(locale) ? `values-${locale}` : `values-b+${locale.split("-").join("+")}`;

export interface AndroidShortcutsInput {
  res: string;
  appDir: string;
  /** The id the build is installed under, a debug build's suffix included. */
  appId: string;
  /** Whether the app has an icon, which stands for an entry without one. */
  icon: boolean;
  locales: readonly string[];
}

/** Writes the resources and answers what the activity's manifest entry says of them. */
export function writeAndroidShortcuts(shortcuts: readonly ShortcutConfig[], input: AndroidShortcutsInput): string[] {
  if (!shortcuts.length) return [];
  const { res, appDir, appId, locales } = input;
  const write = (folder: string, name: string, data: string | Uint8Array) => {
    mkdirSync(join(res, folder), { recursive: true });
    writeFileSync(join(res, folder, name), data);
  };
  const xml = (root: string, lines: string[], attributes = "") =>
    ['<?xml version="1.0" encoding="utf-8"?>', `<${root}${attributes}>`, ...lines, `</${root}>`, ""].join("\n");
  const strings = (locale?: string) =>
    xml(
      "resources",
      shortcuts.map(
        (entry, i) =>
          `    <string name="akan_shortcut_${i}">${androidStringText(shortcutTitleIn(entry, locale, locales))}</string>`,
      ),
    );
  write("values", "akan_shortcuts.xml", strings());
  //? The first language has a folder of its own too: without it a phone in that language takes another one it also lists.
  if (shortcuts.some(({ title }) => typeof title !== "string"))
    for (const locale of locales) write(valuesFolder(locale), "akan_shortcuts.xml", strings(locale));
  const entries = shortcuts.map(({ id, icon, url }, i) => {
    if (icon?.image) {
      const image = readPng(resolve(appDir, icon.image), `the icon of shortcut "${id}"`);
      write("drawable-xxxhdpi", `akan_shortcut_${i}.png`, encodePng(contain(image, 192, 192))); // 48 dp
    }
    const drawable = icon?.image ? `@drawable/akan_shortcut_${i}` : input.icon ? "@mipmap/ic_launcher" : null;
    return [
      `    <shortcut android:shortcutId="${listedShortcut(id)}" android:enabled="true"${drawable ? ` android:icon="${drawable}"` : ""} android:shortcutShortLabel="@string/akan_shortcut_${i}">`,
      `        <intent android:action="android.intent.action.VIEW" android:targetPackage="${appId}" android:targetClass="com.akanjs.plugins.shortcuts.ShortcutActivity">`,
      `            <extra android:name="url" android:value="${escapeXml(url)}" />`,
      "        </intent>",
      "    </shortcut>",
    ].join("\n");
  });
  write(
    "xml",
    "akan_shortcuts.xml",
    xml("shortcuts", entries, ' xmlns:android="http://schemas.android.com/apk/res/android"'),
  );
  return ['<meta-data android:name="android.app.shortcuts" android:resource="@xml/akan_shortcuts" />'];
}
