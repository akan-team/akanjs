// Merges the manifests of pinned AARs into what akan-native's generated manifest takes (akanjs readiness O8),
// the part of Gradle's manifest merger these libraries need (docs/research/android-aar-closure.md §5.2):
// - ${applicationId} and native.values are filled in, the tools: namespace is dropped, short class names get the library's package
// - uses-permission and permission once per name; <queries> entries in one element
// - a maxSdkVersion or a flag of uses-permission stays only when every library that asks says the same or more
// - uses-feature once per name, required when one library requires it
// - what the app names itself stays as the app has it, and what it marks tools:node="remove" goes. A component of its
//   own gets what a library's of that name has beside: Kakao's guide has the app declare the library's activity again,
//   with the app's scheme
// - components (activity, service, receiver, provider) with the same android:name become one, their
//   meta-data once per name and their intent filters once each: Firebase declares
//   ComponentDiscoveryService in four AARs, each with its own registrar meta-data, and finds its
//   components by reading all of them. Two libraries that say something different there need the app's word
// - application meta-data once per name; of the application's attributes only appComponentFactory
//   (androidx.core's), which Gradle would add as well

import { errorMessage } from "../../../core/src/errors.ts";
import { CliError, log } from "./log.ts";
import { fillValues } from "./native-values.ts";
import { CLASS_NAME } from "./r8.ts";
import { attr, parseXml, serializeXml, type XmlElement } from "./xml.ts";

export interface LibraryManifest {
  /** For messages. */
  from: string;
  xml: string;
}

/** What the app's own manifest says, against which the libraries' is held. */
export interface AppManifest {
  applicationId: string;
  /** native.values, for a library's other placeholders. */
  values?: Record<string, string>;
  /** Permissions the app has without any library. */
  permissions?: string[];
  /** Its elements at the <manifest> level. */
  xml?: string[];
  /** Its elements inside <application>, those of its plugins too. */
  applicationXml?: string[];
  /** From `withoutRemovals`. */
  removed?: Set<string>;
}

export interface MergedManifest {
  /** uses-permission names. */
  permissions: string[];
  /** XML at the <manifest> level: permission definitions, limited permissions, features and one <queries>. */
  manifestXml: string[];
  /** XML inside <application>: the app's, with what libraries add to an element of it, then theirs. */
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

export const fullClassName = (name: string, library: string) =>
  name.startsWith(".") ? library + name : name.includes(".") ? name : `${library}.${name}`;

const isTakenOut = (e: XmlElement) => attr(e, "tools:node")?.startsWith("remove") ?? false;

/** Replaces ${applicationId}, completes class names and drops tools: attributes, in place, through the whole tree. */
function clean(element: XmlElement, applicationId: string, library: string): XmlElement {
  const isClass = (n: string) => CLASS_ATTRS.has(n) || (n === "android:name" && COMPONENTS.has(element.name));
  element.attrs = element.attrs
    .filter(([n]) => !n.startsWith("tools:") && n !== "xmlns:tools")
    .map(([n, v]) => [n, v.replaceAll(`\${applicationId}`, applicationId)])
    .map(([n = "", v = ""]) => [n, isClass(n) ? fullClassName(v, library) : v]);
  element.children = element.children.filter((c) => !isTakenOut(c));
  for (const c of element.children) clean(c, applicationId, library);
  return element;
}

const named = (e: XmlElement) => `${e.name.replace(/-sdk-23$/, "")} ${attr(e, "android:name")}`;

/** For editors and lint, or what the merge does anyway: the app's own word stands. */
const QUIET_TOOLS = /^(xmlns:tools|tools:(ignore|targetApi|locale|replace))$/;

/** Takes the tools: attributes off, with a warning for those that have no effect here. */
function withoutTools(element: XmlElement, isTop = true): XmlElement {
  for (const [n, v] of element.attrs) {
    const isMerge = n === "tools:node" && (v === "merge" || (isTop && v === "replace"));
    if (n.startsWith("tools:") && !QUIET_TOOLS.test(n) && !isMerge)
      log.warn(
        `native.android: ${n}="${v}" on ${named(element)} takes nothing out of a library; tools:node="remove" or "replace" on an element at the top does`,
      );
  }
  return {
    ...element,
    attrs: element.attrs.filter(([n]) => !n.startsWith("tools:") && n !== "xmlns:tools"),
    children: element.children.flatMap((c) => {
      const kept = withoutTools(c, false);
      return isTakenOut(c) ? [] : kept;
    }),
  };
}

const elementsIn = (where: string, xml: string) => {
  try {
    return parseXml(`<fragment>${xml}</fragment>`).children;
  } catch (error) {
    throw new CliError(`${where}: ${errorMessage(error)}`);
  }
};

/** The app's XML from `setting` without tools:, and which elements of the libraries it takes out or replaces. */
export function withoutRemovals(setting: string, lines: string[]): { kept: string[]; removed: Set<string> } {
  const removed = new Set<string>();
  // One element may run over several entries of the list.
  const xml = lines.join("\n");
  if (!xml.includes("tools:")) return { kept: xml ? [xml] : [], removed };
  const kept = elementsIn(setting, xml).flatMap((element) => {
    const node = attr(element, "tools:node");
    if (node === "remove" || node === "replace") removed.add(named(element));
    return node === "remove" ? [] : serializeXml(withoutTools(element));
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

const sorted = (e: XmlElement): XmlElement => ({
  ...e,
  attrs: e.attrs.toSorted(([a], [b]) => (a < b ? -1 : 1)),
  children: e.children.map(sorted),
});
const key = (e: XmlElement) => serializeXml(sorted(e));

/** Told of a part that both have with another value, which stays as `target` has it. */
type OnDifference = (part: string, isDecidedBy: (own: XmlElement) => boolean) => void;

/** Adds `extra`'s attributes that `target` lacks and its children under the merge rules. */
function mergeInto(target: XmlElement, extra: XmlElement, onDifference: OnDifference = () => {}): void {
  for (const [n, v] of extra.attrs) {
    const has = attr(target, n);
    if (has === undefined) target.attrs.push([n, v]);
    else if (has !== v) onDifference(`${n} is "${has}" and "${v}"`, (own) => attr(own, n) !== undefined);
  }
  const metaData = (e: XmlElement, name = "") =>
    e.children.find((c) => c.name === "meta-data" && attr(c, "android:name") === name);
  for (const child of extra.children) {
    const name = child.name === "meta-data" ? attr(child, "android:name") : undefined;
    const same = name ? metaData(target, name) : target.children.find((c) => key(c) === key(child));
    if (!same) target.children.push(child);
    else if (key(same) !== key(child)) onDifference(`meta-data ${name}`, (own) => !!metaData(own, name));
  }
}

interface Difference {
  id: string;
  message: string;
  isDecidedBy: (own: XmlElement) => boolean;
}

/** What the libraries have inside <application>: components and meta-data once per name, anything else once. */
function mergeApplications(items: { from: string; element: XmlElement }[]) {
  const merged = new Map<string, { from: string; element: XmlElement }>();
  const differences: Difference[] = [];
  for (const { from, element } of items) {
    const isComponent = COMPONENTS.has(element.name);
    const id = isComponent || element.name === "meta-data" ? named(element) : key(element);
    const first = merged.get(id);
    if (!first) {
      merged.set(id, { from, element });
      continue;
    }
    const onDifference: OnDifference = (part, isDecidedBy) =>
      differences.push({ id, isDecidedBy, message: `${first.from} and ${from} differ on ${id}: ${part}` });
    if (isComponent) mergeInto(first.element, element, onDifference);
    else if (key(first.element) !== key(element)) onDifference("its value", () => true);
  }
  const rank = ({ name }: XmlElement) => (COMPONENTS.has(name) ? 0 : name === "meta-data" ? 1 : 2);
  const elements = [...merged.values()].map(({ element }) => element).sort((a, b) => rank(a) - rank(b));
  return { elements, differences };
}

/** Merges what a library has under a name the app uses too into the app's element, and leaves the rest. */
function mergeIntoApp(fragments: string[], applicationId: string, elements: XmlElement[]) {
  const own = new Map<string, XmlElement>();
  const taken = new Set<XmlElement>();
  if (!elements.length) return { xml: fragments, own, rest: elements };
  const xml = fragments.map((fragment) => {
    const filled = fragment.replaceAll(`\${applicationId}`, applicationId);
    const parsed = elementsIn("native.android.application or a plugin's android.applicationXml", filled);
    const changed = parsed.filter((element) => {
      const name = attr(element, "android:name");
      if (!name) return false;
      const isComponent = COMPONENTS.has(element.name);
      const id = `${element.name} ${isComponent ? fullClassName(name, applicationId) : name}`;
      own.set(id, structuredClone(element));
      const theirs = elements.filter((e) => !taken.has(e) && named(e) === id);
      for (const their of theirs) {
        taken.add(their);
        if (isComponent) mergeInto(element, their);
      }
      return isComponent && theirs.length > 0;
    });
    return changed.length ? parsed.map((e) => indented(e, "        ")).join("\n        ") : fragment;
  });
  return { xml, own, rest: elements.filter((e) => !taken.has(e)) };
}

const indented = (e: XmlElement, depth: string) => serializeXml(e, "").replaceAll("\n", `\n${depth}`);

export function mergeLibraryManifests(manifests: LibraryManifest[], app: AppManifest): MergedManifest {
  const { applicationId, xml: appXml = [], applicationXml = [], removed = new Set() } = app;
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
  const items: { from: string; element: XmlElement }[] = [];
  const applicationAttrs: [string, string][] = [];

  for (const { from, xml } of manifests) {
    let root: XmlElement;
    try {
      const parsed = parseXml(xml);
      root = clean(parsed, applicationId, attr(parsed, "package") ?? "");
    } catch (error) {
      throw new Error(`${from}: ${errorMessage(error)}`);
    }
    const filled = (element: XmlElement) => fillValues(element, app.values ?? {}, from);
    for (const raw of root.children) {
      if (isRemoved(raw)) continue;
      const child = raw.name === "application" ? raw : filled(raw);
      const name = attr(child, "android:name");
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
        for (const raw of child.children) {
          if (isRemoved(raw)) continue;
          const element = filled(raw);
          const name = attr(element, "android:name") ?? "";
          if (COMPONENTS.has(element.name) && !CLASS_NAME.test(name))
            throw new CliError(`${from}: <${element.name}> is named ${JSON.stringify(name)}, which is no class name`);
          items.push({ from, element });
        }
      }
      // uses-sdk: akan-native's manifest sets the SDK levels.
    }
  }

  const { elements, differences } = mergeApplications(items);
  const components = elements.filter((e) => COMPONENTS.has(e.name)).map((e) => attr(e, "android:name") ?? "");
  const inApp = mergeIntoApp(applicationXml, applicationId, elements);
  const undecided = differences.filter(({ id, isDecidedBy }) => {
    const element = inApp.own.get(id);
    return !element || !isDecidedBy(element);
  });
  if (undecided.length)
    throw new CliError(
      `${undecided.map(({ message }) => message).join("\n")}\nDecide it with that element and the value you want in native.android.application.`,
    );
  const own = new Set(app.permissions);
  const isLimited = (e: XmlElement) => e.attrs.length > 1;
  return {
    permissions: [...permissions].flatMap(([name, e]) => (isLimited(e) ? [] : name)),
    manifestXml: [
      ...[...permissions].flatMap(([name, e]) => (isLimited(e) && !own.has(name) ? indented(e, "    ") : [])),
      ...[...features.values(), ...permissionDefs.values()].map((e) => indented(e, "    ")),
      ...(queries.children.length ? [indented(queries, "    ")] : []),
    ],
    applicationXml: [...inApp.xml, ...inApp.rest.map((e) => indented(e, "        "))],
    applicationAttrs,
    components: components.filter((name) => name.includes(".")),
    removed: taken,
  };
}
