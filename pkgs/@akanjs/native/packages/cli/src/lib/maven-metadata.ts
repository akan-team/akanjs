// What a Maven repository says about one library: its POM (with parents and imported platforms) and, where the POM
// carries Gradle's marker, the .module file, read as Gradle reads them for an Android app's release build.

import { createHash } from "node:crypto";
import { errorMessage } from "../../../core/src/errors.ts";
import { atMost } from "./at-most.ts";
import { fetchHttps } from "./https.ts";
import { CliError, printable } from "./log.ts";
import { COORDINATE } from "./maven-manifest.ts";
import { parseVersion, type VersionAsk } from "./maven-version.ts";
import type { License } from "./maven.ts";
import { parseXml, type XmlElement } from "./xml.ts";

export interface MavenRepository {
  /** https, ending in "/". */
  url: string;
  /** The groups asked for here and nowhere else; none only for Google's and Central's own. */
  groups?: string[];
}

export const PUBLIC_REPOSITORIES: readonly MavenRepository[] = [
  { url: "https://dl.google.com/dl/android/maven2/" },
  { url: "https://repo1.maven.org/maven2/" },
];

/** akanjs's own kotlin-stdlib takes the place of the whole family. */
export const KOTLIN_STDLIB = /^org\.jetbrains\.kotlin:kotlin-stdlib(-jdk7|-jdk8|-common)?$/;

type Exclusion = [group: string, artifact: string];

export interface MavenEdge extends VersionAsk {
  /** "group:artifact". */
  key: string;
  excludes: Exclusion[];
  /** A BOM: it brings no file, only the versions it names. */
  platform?: boolean;
  /** The POM asks for the AAR of a library whose own POM names no packaging. */
  aar?: boolean;
}

export interface MavenModule {
  key: string;
  version: string;
  /** The library its Gradle file sends an Android app to: okio-jvm for okio. */
  movedTo?: string;
  /** None: only a name for others (a BOM, a library that moved). */
  file?: { url: string; packaging: "aar" | "jar"; sha256?: string };
  pom: { url: string; sha256: string; size: number };
  licenses: License[];
  /** The parent POM the licenses come from. */
  licensesFrom?: string;
  edges: MavenEdge[];
  constraints: MavenEdge[];
}

interface PomFile {
  coordinate: string;
  repository: string;
  url: string;
  sha256: string;
  size: number;
  root: XmlElement;
  gradle: boolean;
  /** Its parent. */
  above?: { key: string; version: string };
}

interface Pom extends PomFile {
  parent: Pom | null;
}

interface PomDependency {
  key: string;
  version?: string;
  scope?: string;
  optional: boolean;
  type?: string;
  classifier?: string;
  excludes: Exclusion[];
}

interface GradleDependency {
  group: string;
  module: string;
  version?: { requires?: string; strictly?: string; prefers?: string; rejects?: string[] };
  excludes?: { group?: string; module?: string }[];
  attributes?: Record<string, unknown>;
}

interface GradleVariant {
  attributes?: Record<string, unknown>;
  dependencies?: GradleDependency[];
  dependencyConstraints?: GradleDependency[];
  files?: { url: string; sha256?: string }[];
  "available-at"?: { group: string; module: string; version: string };
}

const MAX_BYTES = 16_000_000;
const RETRY_MS = [1_000, 4_000, 10_000];
const FILE_NAME = /^[\w.+-]+\.(aar|jar)$/;

const child = (element: XmlElement | undefined, name: string) => element?.children.find((c) => c.name === name);
const textOf = (element: XmlElement | undefined, name: string) => child(element, name)?.text;
const pathOf = (key: string, version: string) => {
  const [group = "", artifact = ""] = key.split(":");
  return `${group.replaceAll(".", "/")}/${artifact}/${version}/`;
};
const fileOf = (key: string, version: string, extension: string) =>
  `${pathOf(key, version)}${key.split(":")[1]}-${version}.${extension}`;

export class MavenMetadata {
  readonly #files = new Map<string, Promise<PomFile | null>>();
  readonly #modules = new Map<string, Promise<MavenModule | null>>();
  readonly #repositories: readonly MavenRepository[];
  readonly #fetcher: typeof fetch;
  readonly #inTurn = atMost(24);

  constructor(repositories: readonly MavenRepository[] = [], fetcher: typeof fetch = fetch) {
    this.#repositories = [...repositories, ...PUBLIC_REPOSITORIES];
    this.#fetcher = fetcher;
  }

  /** Where a group is looked for: only its own repositories when one names it, so that nobody can shadow it on Central. */
  repositoriesFor(key: string): string[] {
    const group = key.split(":")[0] ?? "";
    const own = this.#repositories.filter((r) => r.groups?.some((g) => group === g || group.startsWith(`${g}.`)));
    return (own.length ? own : this.#repositories.filter((r) => !r.groups)).map((r) => r.url);
  }

  module(key: string, version: string, by?: string): Promise<MavenModule | null> {
    const coordinate = `${key}:${version}`;
    const known = this.#modules.get(coordinate) ?? this.#readModule(key, version, by);
    this.#modules.set(coordinate, known);
    return known;
  }

  /** The versions a platform (BOM) names. */
  async platform(key: string, version: string, by?: string): Promise<MavenEdge[] | null> {
    const pom = await this.#pom(key, version, by);
    if (!pom) return null;
    const edges = [...(await this.#managed(pom))].map(([managed, { version: text }]) => ({
      key: managed,
      excludes: [],
      ...parseVersion(text),
    }));
    return edges.filter((edge) => edge.version);
  }

  async #readModule(key: string, version: string, by?: string): Promise<MavenModule | null> {
    const pom = await this.#pom(key, version, by);
    if (!pom) return null;
    const about = {
      key,
      version,
      pom: { url: pom.url, sha256: pom.sha256, size: pom.size },
      ...licensesOf(pom),
    };
    const gradle = pom.gradle ? await this.#text([pom.repository], fileOf(key, version, "module")) : null;
    if (gradle) return { ...about, ...this.#fromGradle(key, version, pom.repository, gradle.text) };
    const packaging = filled(pom)(textOf(pom.root, "packaging")) ?? "jar";
    const extension = packaging === "aar" ? "aar" : "jar";
    return {
      ...about,
      ...(packaging === "pom"
        ? {}
        : { file: { url: pom.repository + fileOf(key, version, extension), packaging: extension } }),
      constraints: [],
      edges: await this.#pomEdges(pom),
    };
  }

  async #pomEdges(pom: Pom): Promise<MavenEdge[]> {
    const managed = await this.#managed(pom);
    return lineage(pom)
      .flatMap((p) => dependenciesIn(child(p.root, "dependencies"), filled(pom)))
      .flatMap((d) => {
        const from = managed.get(d.key);
        const scope = d.scope ?? from?.scope ?? "compile";
        if (d.optional || (scope !== "compile" && scope !== "runtime")) return [];
        if (d.classifier)
          throw new CliError(`${pom.coordinate} needs the "${d.classifier}" file of ${d.key}, which is not supported`);
        return [
          {
            key: d.key,
            excludes: [...d.excludes, ...(from?.excludes ?? [])],
            ...parseVersion(d.version ?? from?.version),
            ...(d.type === "aar" ? { aar: true } : {}),
          },
        ];
      });
  }

  /** dependencyManagement as Maven merges it: the nearest POM wins, imported platforms fill in what is left. */
  async #managed(pom: Pom, below: string[] = []): Promise<Map<string, PomDependency>> {
    if (below.includes(pom.coordinate)) throw new CliError(`the platforms ${pom.coordinate} imports lead back to it`);
    const own = new Map<string, PomDependency>();
    const imports: PomDependency[] = [];
    for (const p of lineage(pom))
      for (const d of dependenciesIn(child(child(p.root, "dependencyManagement"), "dependencies"), filled(pom))) {
        if (d.scope === "import") imports.push(d);
        else own.set(d.key, d);
      }
    for (const { key, version } of imports) {
      const platform = version ? await this.#pom(key, version, pom.coordinate) : null;
      if (!platform) throw new CliError(`${pom.coordinate} imports ${key}:${version ?? "?"}, which was not found`);
      for (const [managed, d] of await this.#managed(platform, [...below, pom.coordinate]))
        if (!own.has(managed)) own.set(managed, d);
    }
    return own;
  }

  #fromGradle(
    key: string,
    version: string,
    repository: string,
    json: string,
  ): Pick<MavenModule, "movedTo" | "file" | "edges" | "constraints"> {
    const coordinate = `${key}:${version}`;
    const variant = releaseVariant((JSON.parse(json) as { variants?: GradleVariant[] }).variants ?? []);
    if (!variant) {
      if (KOTLIN_STDLIB.test(key)) return { edges: [], constraints: [] };
      throw new CliError(`${coordinate} has no variant for an Android app`);
    }
    const at = variant["available-at"];
    if (at) {
      const movedTo = `${at.group}:${at.module}`;
      return { movedTo, edges: [{ key: movedTo, version: at.version, excludes: [] }], constraints: [] };
    }
    const edges = {
      edges: (variant.dependencies ?? []).map(gradleEdge),
      constraints: (variant.dependencyConstraints ?? []).map(gradleEdge),
    };
    const [file, ...more] = variant.files ?? [];
    if (!file) return edges;
    const packaging = FILE_NAME.exec(file.url)?.[1] as "aar" | "jar" | undefined;
    if (!packaging || more.length)
      throw new CliError(
        `${coordinate} ships as ${[file, ...more].map((f) => f.url).join(", ")}, not as one AAR or JAR`,
      );
    return {
      ...edges,
      file: {
        url: repository + pathOf(key, version) + file.url,
        packaging,
        ...(file.sha256 ? { sha256: file.sha256 } : {}),
      },
    };
  }

  /** Everything a library names passes here before it is asked for: its name becomes an address and a file's name. */
  async #pom(key: string, version: string, by?: string, below: string[] = []): Promise<Pom | null> {
    const coordinate = `${key}:${version}`;
    if (!COORDINATE.test(coordinate))
      throw new CliError(
        `${JSON.stringify(coordinate)}${by ? `, which ${by} asks for,` : ""} is not "group:artifact:version"`,
      );
    if (below.includes(coordinate)) throw new CliError(`the parents of ${coordinate} lead back to it`);
    const read = this.#files.get(coordinate) ?? this.#readPom(key, version);
    this.#files.set(coordinate, read);
    const file = await read;
    if (!file) return null;
    const { above } = file;
    const parent = above ? await this.#pom(above.key, above.version, coordinate, [...below, coordinate]) : null;
    if (above && !parent)
      throw new CliError(`${coordinate}: its parent POM ${above.key}:${above.version} was not found`);
    return { ...file, parent };
  }

  async #readPom(key: string, version: string): Promise<PomFile | null> {
    const found = await this.#text(this.repositoriesFor(key), fileOf(key, version, "pom"));
    if (!found) return null;
    const coordinate = `${key}:${version}`;
    const root = readXml(coordinate, found.text);
    const parent = child(root, "parent");
    const above = parent && {
      key: `${textOf(parent, "groupId")}:${textOf(parent, "artifactId")}`,
      version: `${textOf(parent, "version")}`,
    };
    const gradle = found.text.includes("published-with-gradle-metadata");
    return { coordinate, ...found, root, gradle, ...(above ? { above } : {}) };
  }

  /** The first of `repositories` that has the file. One that does not answer is an error: another could hold something else. */
  async #text(repositories: string[], path: string) {
    for (const [i, repository] of repositories.entries()) {
      const url = repository + path;
      const bytes = await this.#inTurn(() => this.#get(url, i === repositories.length - 1));
      if (bytes)
        return {
          repository,
          url,
          text: new TextDecoder().decode(bytes),
          sha256: createHash("sha256").update(bytes).digest("hex"),
          size: bytes.length,
        };
    }
    return null;
  }

  /** Some file stores say 403 for what they do not have, which is an answer only where no other one is asked next. */
  async #get(url: string, last: boolean): Promise<Uint8Array | null> {
    for (const wait of [...RETRY_MS, 0]) {
      const res = await fetchHttps(url, this.#fetcher).catch((error) => {
        throw error instanceof CliError ? error : new CliError(`${url} could not be read: ${errorMessage(error)}`);
      });
      if (res.status === 404 || (last && res.status === 403)) return null;
      if (res.ok) {
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (bytes.length > MAX_BYTES)
          throw new CliError(`${url} is ${bytes.length} bytes, too large for a description`);
        return bytes;
      }
      if (!wait || (res.status !== 429 && res.status < 500))
        throw new CliError(`${url} could not be read: HTTP ${res.status}`);
      await Bun.sleep(wait);
    }
    return null;
  }
}

function readXml(coordinate: string, text: string): XmlElement {
  try {
    return parseXml(text);
  } catch (error) {
    throw new CliError(`the POM of ${coordinate}: ${errorMessage(error)}`);
  }
}

/** From the farthest parent down to the POM itself. */
const lineage = (pom: Pom): Pom[] => [...(pom.parent ? lineage(pom.parent) : []), pom];

function filled(pom: Pom): (text: string | undefined) => string | undefined {
  const [key, version] = [pom.coordinate.slice(0, pom.coordinate.lastIndexOf(":")), pom.coordinate.split(":")[2]];
  const [group, artifact] = key.split(":");
  const values = new Map<string, string | undefined>();
  for (const p of lineage(pom))
    for (const property of child(p.root, "properties")?.children ?? []) values.set(property.name, property.text ?? "");
  for (const prefix of ["project.", "pom.", ""]) {
    values.set(`${prefix}groupId`, group);
    values.set(`${prefix}artifactId`, artifact);
    values.set(`${prefix}version`, version);
  }
  const [parentGroup, , parentVersion] = pom.parent?.coordinate.split(":") ?? [];
  values.set("project.parent.groupId", parentGroup);
  values.set("project.parent.version", parentVersion);
  return (text) => {
    let out = text;
    for (let depth = 0; depth < 8 && out?.includes("${"); depth++)
      out = out.replace(/\$\{([^}]+)\}/g, (all, name: string) => values.get(name.trim()) ?? all);
    return out;
  };
}

function dependenciesIn(list: XmlElement | undefined, fill: (text?: string) => string | undefined): PomDependency[] {
  return (list?.children ?? []).map((d) => {
    const read = (name: string) => fill(textOf(d, name));
    return {
      key: `${read("groupId")}:${read("artifactId")}`,
      version: read("version"),
      scope: read("scope"),
      optional: read("optional") === "true",
      type: read("type"),
      classifier: read("classifier"),
      excludes: (child(d, "exclusions")?.children ?? []).map((e): Exclusion => [
        fill(textOf(e, "groupId")) ?? "*",
        fill(textOf(e, "artifactId")) ?? "*",
      ]),
    };
  });
}

function licensesOf(pom: Pom): Pick<MavenModule, "licenses" | "licensesFrom"> {
  const named = lineage(pom)
    .reverse()
    .find((p) => child(p.root, "licenses")?.children.length);
  const licenses = (child(named?.root, "licenses")?.children ?? []).map((license): License => {
    const [name, url] = ["name", "url"].map((part) => printable(textOf(license, part) ?? "").trim());
    return { name: name || url || "unnamed", ...(url ? { url } : {}) };
  });
  return { licenses, ...(named && named !== pom ? { licensesFrom: named.coordinate } : {}) };
}

/** The variant releaseRuntimeClasspath of an Android app takes. */
function releaseVariant(variants: GradleVariant[]): GradleVariant | undefined {
  const of = (variant: GradleVariant, name: string) => variant.attributes?.[name];
  const score = (v: GradleVariant) =>
    (of(v, "org.jetbrains.kotlin.platform.type") === "androidJvm" ? 8 : 0) +
    (of(v, "org.gradle.jvm.environment") === "android" ? 4 : 0) +
    (of(v, "com.android.build.api.attributes.BuildTypeAttr") === "release" ? 2 : 0) -
    (of(v, "com.android.build.api.attributes.BuildTypeAttr") === "debug" ? 8 : 0) +
    (of(v, "org.gradle.usage") === "java-runtime" ? 1 : 0) +
    ((of(v, "org.gradle.category") ?? "library") === "library" ? 1 : 0);
  return variants
    .filter(
      (v) =>
        ["java-runtime", "kotlin-runtime"].includes(String(of(v, "org.gradle.usage"))) &&
        of(v, "org.gradle.category") !== "documentation" &&
        !["js", "native", "wasm", "common"].includes(String(of(v, "org.jetbrains.kotlin.platform.type"))),
    )
    .sort((a, b) => score(b) - score(a))[0];
}

function gradleEdge(d: GradleDependency): MavenEdge {
  const { requires, strictly, prefers, rejects } = d.version ?? {};
  const strict = strictly ? parseVersion(strictly) : {};
  return {
    key: `${d.group}:${d.module}`,
    excludes: (d.excludes ?? []).map((e): Exclusion => [e.group ?? "*", e.module ?? "*"]),
    ...parseVersion(requires ?? strict.version),
    ...(strictly ? { within: strict.within ?? `[${strictly}]` } : {}),
    ...(prefers ? { prefers } : {}),
    ...(rejects?.length ? { rejects } : {}),
    ...(["platform", "enforced-platform"].includes(String(d.attributes?.["org.gradle.category"]))
      ? { platform: true }
      : {}),
  };
}
