import { CliError } from "../util/cliError";

export interface NativeLibraryOptions {
  /** `group:artifact:version` on Maven, `https://…/repository@version` for a Swift package, or an XCFramework's ZIP. */
  library: string;
  /** The plugin that calls it, `native/<plugin>/`; made when it is not there. */
  plugin: string;
  /** Where the library's group comes from when neither Google's repository nor Maven Central has it. */
  repository?: string;
  /** What of a Swift package the plugin links. */
  product?: string;
}

/** The part of `native-plugin.json` that names a platform's sources and libraries. */
export interface PlatformEntry {
  maven?: string[];
  mavenRepositories?: { url: string; groups: string[] }[];
  swiftPackages?: { url: string; version: string; products: string[] }[];
  xcframeworks?: { url: string; sha256: string }[];
  [key: string]: unknown;
}

export interface NativeLibraryNeed {
  platform: "android" | "ios";
  /** What a plugin made for it is called. */
  plugin: string;
  /** The entry with the library in it, in place of another version. `sha256` is asked for a ZIP only. */
  into: (entry: PlatformEntry, sha256: (url: string) => Promise<string>) => Promise<PlatformEntry>;
}

const COORDINATE = /^([A-Za-z0-9_.-]+):([A-Za-z0-9_.-]+):[A-Za-z0-9_.+-]+$/;
const PACKAGE = /^(https:\/\/[^@\s]+)@(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/;
const BINARY = /^https:\/\/[^@\s?#]+\.zip$/;

const pluginNamed = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+|-+$/g, "");

const addressOf = (url: string) => url.replace(/\/$/, "").replace(/\.git$/, "");
const lastPart = (url: string) => addressOf(url).split("/").at(-1) ?? "";

const mavenNeed = (library: string, repository?: string): NativeLibraryNeed => {
  const [, group = "", artifact = ""] = COORDINATE.exec(library) ?? [];
  return {
    platform: "android",
    plugin: pluginNamed(artifact),
    into: async ({ maven = [], mavenRepositories = [], ...entry }) => {
      const kept = maven.filter((one) => !one.startsWith(`${group}:${artifact}:`));
      const others = mavenRepositories.filter(({ url }) => url !== repository);
      const groups = mavenRepositories.find(({ url }) => url === repository)?.groups ?? [];
      const repositories = repository
        ? [...others, { url: repository, groups: [...new Set([...groups, group])].sort() }]
        : mavenRepositories;
      return {
        ...entry,
        maven: [...kept, library].sort(),
        ...(repositories.length ? { mavenRepositories: repositories } : {}),
      };
    },
  };
};

const packageNeed = (url: string, version: string, product: string): NativeLibraryNeed => ({
  platform: "ios",
  plugin: pluginNamed(lastPart(url)),
  into: async ({ swiftPackages = [], ...entry }) => {
    const isSame = (one: { url: string }) => addressOf(one.url) === addressOf(url);
    const products = [...new Set([...(swiftPackages.find(isSame)?.products ?? []), product])].sort();
    return { ...entry, swiftPackages: [...swiftPackages.filter((one) => !isSame(one)), { url, version, products }] };
  },
});

const binaryNeed = (url: string): NativeLibraryNeed => ({
  platform: "ios",
  plugin: pluginNamed(lastPart(url).replace(/(\.xcframework)?\.zip$/, "")),
  into: async ({ xcframeworks = [], ...entry }, sha256) => ({
    ...entry,
    xcframeworks: [...xcframeworks.filter((one) => one.url !== url), { url, sha256: await sha256(url) }],
  }),
});

export const nativeLibraryNeed = ({
  library,
  repository,
  product,
}: Pick<NativeLibraryOptions, "library" | "repository" | "product">): NativeLibraryNeed => {
  const usage = (message: string) => new CliError("usage", message);
  if (repository !== undefined && (!URL.canParse(repository) || new URL(repository).protocol !== "https:"))
    throw usage(`--repository takes an https address, not "${repository}".`);
  const [, url, version] = PACKAGE.exec(library) ?? [];
  if (product !== undefined && !url) throw usage("--product is for a Swift package, https://…/repository@1.2.0.");
  if (COORDINATE.test(library)) return mavenNeed(library, repository);
  if (repository !== undefined) throw usage("--repository is for a Maven library.");
  if (url && version) {
    if (!product) throw usage(`Name what the plugin links of ${url} with --product <name>.`);
    return packageNeed(url, version, product);
  }
  if (BINARY.test(library)) return binaryNeed(library);
  throw usage(
    `"${library}" is no library with one exact version: com.example:login-sdk:1.2.0 on Maven, https://github.com/example/login-sdk@1.2.0 for a Swift package, or the https address of an XCFramework's .zip.`,
  );
};
