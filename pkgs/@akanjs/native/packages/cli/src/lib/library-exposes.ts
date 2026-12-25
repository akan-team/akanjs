// What a library's manifest opens beyond the app itself: `akan lock-native` shows it, since the merge adds it unseen.

import { attr, type XmlElement } from "./xml.ts";

const COMPONENTS = ["activity", "activity-alias", "service", "receiver", "provider"];

/** Components that other apps can call, and provider names that only one installed app can have. */
export function exposedBy(manifest: XmlElement): string[] {
  const pkg = attr(manifest, "package") ?? "";
  const components = manifest.children.find(({ name }) => name === "application")?.children ?? [];
  return components
    .filter(({ name }) => COMPONENTS.includes(name))
    .flatMap((component) => {
      const name = attr(component, "android:name") ?? "";
      const label = `${component.name} ${name.startsWith(".") || !name.includes(".") ? `${pkg}.${name.replace(/^\./, "")}` : name}`;
      const fixed = (attr(component, "android:authorities") ?? "")
        .split(";")
        .filter((authority) => authority && !/\$\{applicationId\}/.test(authority));
      const exported =
        attr(component, "android:exported") ?? `${component.children.some((c) => c.name === "intent-filter")}`;
      const guard = attr(component, "android:permission");
      return [
        ...(exported === "false" ? [] : [guard ? `${label} (${guard})` : label]),
        ...fixed.map((authority) => `${label} at ${authority}`),
      ];
    })
    .sort();
}

/** Without these, Google Play does not offer the app to a phone. */
export const featuresNeededBy = (manifest: XmlElement): string[] =>
  manifest.children
    .filter((e) => e.name === "uses-feature" && attr(e, "android:required") !== "false")
    .flatMap((e) => attr(e, "android:name") ?? [])
    .sort();
