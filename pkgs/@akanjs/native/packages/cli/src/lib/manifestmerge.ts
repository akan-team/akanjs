// Merges the manifests of pinned AARs into what akan-native's generated manifest takes (akanjs readiness O8),
// the part of Gradle's manifest merger these libraries need (docs/research/android-aar-closure.md §5.2):
// - ${applicationId} is replaced, the tools: namespace is dropped, short class names get the library's package
// - uses-permission and permission once per name; <queries> entries in one element
// - a maxSdkVersion or a flag of uses-permission stays only when every library that asks says the same or more
// - uses-feature once per name, required when one library requires it
// - what the app names itself stays as the app has it, and what it marks tools:node="remove" goes
// - components (activity, service, receiver, provider) with the same android:name become one, their
//   meta-data once per name and their intent filters once each: Firebase declares
//   ComponentDiscoveryService in four AARs, each with its own registrar meta-data, and finds its
//   components by reading all of them
// - application meta-data once per name; of the application's attributes only appComponentFactory
//   (androidx.core's), which Gradle would add as well

import { errorMessage } from "../../../core/src/errors.ts";
import { CliError } from "./log.ts";
import { attr, parseXml, serializeXml, type XmlElement } from "./xml.ts";

export interface LibraryManifest {
  /** For messages. */
  from: string;
  xml: string;
}

/** What the app's own manifest says, against which the libraries' is held. */
export interface AppManifest {
  applicationId: string;
  /** Permissions the app has without any library. */
  permissions?: string[];
  /** Its elements at the <manifest> level. */
  xml?: string[];
  /** From `withoutRemovals`. */
  removed?: Set<string>;
}

export interface MergedManifest {
  /** uses-permission names. */
  permissions: string[];
  /** XML at the <manifest> level: permission definitions, limited permissions, features and one <queries>. */
  manifestXml: string[];
  /** XML inside <application>: components and meta-data. */
  applicationXml: string[];
  /** Attributes for <application>, e.g. android:appComponentFactory. */
  applicationAttrs: [string, string][];
  /** Component classes, for R8 keep rules. */
  components: string[];
  /** Which of `removed` some library had. */
  removed: Set<string>;
}

const COMPONENTS = new Set(["activity", "activity-alias", "service", "receiver", "provider"]);
const PERMISSION_DEFINITIONS = new Set(["permission", "permission-group", "permission-tree"]);
const KEPT_APPLICATION_ATTRS = ["android:appComponentFactory"];
const CLASS_ATTRS = new Set(["android:targetActivity", "android:parentActivityName", "android:appComponentFactory"]);

const fullClassName = (name: string, library: string) =>
  name.startsWith(".") ? library + name : name.includes(".") ? name : `${library}.${name}`;

/** Replaces ${applicationId}, completes class names and drops tools: attributes, in place, through the whole tree. */
function clean(element: XmlElement, applicationId: string, library: string): XmlElement {
  const isClass = (n: string) => CLASS_ATTRS.has(n) || (n === "android:name" && COMPONENTS.has(element.name));
  element.attrs = element.attrs
    .filter(([n]) => !n.startsWith("tools:") && n !== "xmlns:tools")
    .map(([n, v]) => [n, v.replaceAll(`\${applicationId}`, applicationId)])
    .map(([n = "", v = ""]) => [n, isClass(n) ? fullClassName(v, library) : v]);
  for (const c of element.children) clean(c, applicationId, library);
  return element;
}

const named = (e: XmlElement) => `${e.name.replace(/-sdk-23$/, "")} ${attr(e, "android:name")}`;

/** The app's XML without the elements that only take something out of the libraries, and what those name. */
export function withoutRemovals(fragments: string[]): { kept: string[]; removed: Set<string> } {
  const removed = new Set<string>();
  const kept = fragments.flatMap((fragment) => {
    if (!fragment.includes("tools:")) return fragment;
    return parseXml(`<fragment>${fragment}</fragment>`).children.flatMap((element) => {
      if (attr(element, "tools:node") === "remove") {
        removed.add(named(element));
        return [];
      }
      const xml = serializeXml(element);
      if (/\stools:\w+="/.test(xml))
        throw new CliError(
          `native.android: of tools: only tools:node="remove" on an element itself works: ${fragment}`,
        );
      return xml;
    });
  });
  return { kept, removed };
}

/** Two libraries ask for one permission: a limit holds only when both have it, and then the wider one. */
function widen(permission: XmlElement, other: XmlElement): void {
  permission.attrs = permission.attrs.flatMap(([n = "", v = ""]) => {
    const theirs = attr(other, n);
    if (n === "android:maxSdkVersion" && theirs) return [[n, String(Math.max(Number(v), Number(theirs)))]];
    return v === theirs ? [[n, v]] : [];
  });
}

const FEATURE_NAME = /<uses-feature\b[^>]*?android:(name|glEsVersion)="([^"]*)"/g;
const PERMISSION_NAME = /<uses-permission\b[^>]*?android:name="([^"]*)"/g;

const glEsVersion = (feature: XmlElement) => Number(attr(feature, "android:glEsVersion") ?? 0);
const isOptional = (feature: XmlElement) => attr(feature, "android:required") === "false";

function sameFeature(a: XmlElement, b: XmlElement): XmlElement {
  const kept = glEsVersion(b) > glEsVersion(a) ? b : a;
  const attrs = kept.attrs.filter(([n]) => n !== "android:required");
  return { ...kept, attrs: isOptional(a) && isOptional(b) ? [...attrs, ["android:required", "false"]] : attrs };
}

const key = (e: XmlElement) => serializeXml(e);

/** Adds `extra`'s attributes that `target` lacks and its children under the merge rules. */
function mergeInto(target: XmlElement, extra: XmlElement): void {
  for (const [n, v] of extra.attrs) if (attr(target, n) === undefined) target.attrs.push([n, v]);
  for (const child of extra.children) {
    const name = attr(child, "android:name");
    const same = target.children.find(
      (c) =>
        c.name === child.name &&
        (child.name === "meta-data" ? attr(c, "android:name") === name : key(c) === key(child)),
    );
    if (!same) target.children.push(child);
  }
}

export function mergeLibraryManifests(manifests: LibraryManifest[], app: AppManifest): MergedManifest {
  const { applicationId, xml: appXml = [], removed = new Set() } = app;
  const appElements = appXml.join("\n");
  const appFeatures = new Set([...appElements.matchAll(FEATURE_NAME)].map(([, n, v]) => (n === "name" ? v : n)));
  const appPermissions = new Set([...appElements.matchAll(PERMISSION_NAME)].map(([, name]) => name));
  const taken = new Set<string>();
  const isRemoved = (element: XmlElement) => {
    if (!removed.has(named(element))) return false;
    taken.add(named(element));
    return true;
  };
  const permissions = new Map<string, XmlElement>();
  const permissionDefs = new Map<string, XmlElement>();
  const features = new Map<string, XmlElement>();
  const queries: XmlElement = { name: "queries", attrs: [], children: [] };
  const components = new Map<string, XmlElement>();
  const metaData = new Map<string, XmlElement>();
  const other = new Map<string, XmlElement>();
  const applicationAttrs: [string, string][] = [];

  for (const { from, xml } of manifests) {
    let root: XmlElement;
    try {
      const parsed = parseXml(xml);
      root = clean(parsed, applicationId, attr(parsed, "package") ?? "");
    } catch (error) {
      throw new Error(`${from}: ${errorMessage(error)}`);
    }
    for (const child of root.children) {
      const name = attr(child, "android:name");
      if (isRemoved(child)) continue;
      if (child.name === "uses-permission" || child.name === "uses-permission-sdk-23") {
        const same = name && permissions.get(name);
        if (same) widen(same, child);
        else if (name && !appPermissions.has(name)) permissions.set(name, { ...child, name: "uses-permission" });
      } else if (child.name === "uses-feature") {
        const feature = name ?? "glEsVersion";
        const same = features.get(feature);
        if (!appFeatures.has(feature)) features.set(feature, same ? sameFeature(same, child) : child);
      } else if (PERMISSION_DEFINITIONS.has(child.name)) {
        if (name && !permissionDefs.has(named(child))) permissionDefs.set(named(child), child);
      } else if (child.name === "queries") {
        mergeInto(queries, child);
      } else if (child.name === "application") {
        for (const a of KEPT_APPLICATION_ATTRS) {
          const value = attr(child, a);
          if (value && !applicationAttrs.some(([n]) => n === a)) applicationAttrs.push([a, value]);
        }
        for (const item of child.children) {
          if (isRemoved(item)) continue;
          const itemName = attr(item, "android:name");
          if (COMPONENTS.has(item.name) && itemName) {
            const id = `${item.name} ${itemName}`;
            const existing = components.get(id);
            if (existing) mergeInto(existing, item);
            else components.set(id, item);
          } else if (item.name === "meta-data" && itemName) {
            if (!metaData.has(itemName)) metaData.set(itemName, item);
          } else if (!other.has(key(item))) other.set(key(item), item);
        }
      }
      // uses-sdk: akan-native's manifest sets the SDK levels.
    }
  }

  const indent = (e: XmlElement, depth: string) => serializeXml(e, "").replaceAll("\n", `\n${depth}`);
  const own = new Set(app.permissions);
  const isLimited = (e: XmlElement) => e.attrs.length > 1;
  return {
    permissions: [...permissions].flatMap(([name, e]) => (isLimited(e) ? [] : name)),
    manifestXml: [
      ...[...permissions].flatMap(([name, e]) => (isLimited(e) && !own.has(name) ? indent(e, "    ") : [])),
      ...[...features.values(), ...permissionDefs.values()].map((e) => indent(e, "    ")),
      ...(queries.children.length ? [indent(queries, "    ")] : []),
    ],
    applicationXml: [...components.values(), ...metaData.values(), ...other.values()].map((e) => indent(e, "        ")),
    applicationAttrs,
    components: [...components.values()].map((e) => attr(e, "android:name")!).filter((n) => n.includes(".")),
    removed: taken,
  };
}
