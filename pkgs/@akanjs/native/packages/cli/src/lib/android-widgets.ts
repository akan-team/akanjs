import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { WidgetKindConfig } from "../config.ts";
import { DEFAULT_WIDGET_FAMILIES } from "./widgets.ts";

export const ANDROID_WIDGET_KIND_META = "com.akanjs.widget.kind";

const xmlText = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

//? aapt2 refuses an unescaped apostrophe in a string resource and reads a leading @ or ? as a reference.
export const androidStringText = (text: string) =>
  xmlText(text.replaceAll("\\", "\\\\").replaceAll("'", "\\'").replaceAll('"', '\\"')).replace(/^([@?])/, "\\$1");

const TAP_RECEIVER =
  '<receiver android:name="com.akanjs.plugins.widget.AkanWidgetTapReceiver" android:exported="false" />';

//? Android has no lock screen sizes: a kind takes the home screen cells of its smallest home screen size.
export function androidWidgetCells(kind: WidgetKindConfig): { width: number; height: number } {
  const families = kind.families ?? DEFAULT_WIDGET_FAMILIES ?? [];
  if (families.includes("small")) return { width: 2, height: 2 };
  if (families.includes("medium")) return { width: 4, height: 2 };
  return { width: 4, height: 4 };
}

export function androidWidgetProviderXml(kind: WidgetKindConfig, index: number): string {
  const { width, height } = androidWidgetCells(kind);
  const dp = (cells: number) => `${cells * 70 - 30}dp`;
  return `<?xml version="1.0" encoding="utf-8"?>
<appwidget-provider xmlns:android="http://schemas.android.com/apk/res/android"
    android:minWidth="${dp(width)}"
    android:minHeight="${dp(height)}"
    android:targetCellWidth="${width}"
    android:targetCellHeight="${height}"
    android:minResizeWidth="${dp(2)}"
    android:minResizeHeight="${dp(1)}"
    android:resizeMode="horizontal|vertical"
    android:updatePeriodMillis="0"
    android:initialLayout="@layout/akan_w_loading"
    android:previewLayout="@layout/akan_w_loading"
    android:description="@string/akan_widget_${index}_description"
    android:widgetCategory="home_screen" />
`;
}

export function androidWidgetReceiverXml(kind: WidgetKindConfig, index: number): string {
  return [
    `<receiver android:name="com.akanjs.generated.AkanWidget${index}" android:exported="true" android:label="@string/akan_widget_${index}_label">`,
    '<intent-filter><action android:name="android.appwidget.action.APPWIDGET_UPDATE" /></intent-filter>',
    `<meta-data android:name="android.appwidget.provider" android:resource="@xml/akan_widget_${index}" />`,
    `<meta-data android:name="${ANDROID_WIDGET_KIND_META}" android:value="${xmlText(kind.id)}" />`,
    "</receiver>",
  ].join("");
}

//? Each <receiver> needs a class of its own; the kind comes from its meta-data, so the subclasses stay empty.
export function androidWidgetClasses(kinds: WidgetKindConfig[]): string {
  return [
    "package com.akanjs.generated",
    "",
    ...kinds.map((_, i) => `class AkanWidget${i} : com.akanjs.plugins.widget.AkanWidgetProvider()`),
    "",
  ].join("\n");
}

export function writeAndroidWidgets(res: string, kotlin: string, kinds: WidgetKindConfig[]): string[] {
  mkdirSync(join(res, "xml"), { recursive: true });
  mkdirSync(join(res, "values"), { recursive: true });
  for (const [i, kind] of kinds.entries())
    writeFileSync(join(res, "xml", `akan_widget_${i}.xml`), androidWidgetProviderXml(kind, i));
  const strings = kinds.flatMap((kind, i) => [
    `    <string name="akan_widget_${i}_label">${androidStringText(kind.name)}</string>`,
    `    <string name="akan_widget_${i}_description">${androidStringText(kind.description ?? kind.name)}</string>`,
  ]);
  writeFileSync(
    join(res, "values", "akan_widget_strings.xml"),
    `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${strings.join("\n")}\n</resources>\n`,
  );
  const dir = join(kotlin, "com", "akanjs", "generated");
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "AkanWidgets.kt"), androidWidgetClasses(kinds));
  return kinds.length ? [...kinds.map(androidWidgetReceiverXml), TAP_RECEIVER] : [];
}
