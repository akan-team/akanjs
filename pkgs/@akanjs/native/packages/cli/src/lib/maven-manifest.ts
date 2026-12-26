import type { MavenRepository } from "./maven-metadata.ts";
import { parseVersion } from "./maven-version.ts";

export const COORDINATE = /^[\w-][\w.-]*:[\w-][\w.-]*:[\w][\w.+-]*$/;
const GROUP = /^[A-Za-z][\w-]*(\.[\w-]+)*$/;
//? One plugin's claim counts for every library of the app, so AndroidX and Kotlin would come from there too.
const PUBLIC_GROUP = /^([a-z]{2,3}|(androidx?|kotlinx?|com\.(android|google)|org\.jetbrains)(\..+)?)$/;

function repositoryProblem(repository: unknown): string | null {
  const { url, groups, ...rest } = (repository ?? {}) as Record<string, unknown>;
  const at = typeof url === "string" && URL.canParse(url) ? new URL(url) : null;
  if (!at || at.protocol !== "https:" || at.username || at.password || at.search || at.hash)
    return `${JSON.stringify(url)} must be an https address without a user name, a query or a hash`;
  if (!Array.isArray(groups) || !groups.length || !groups.every((g) => typeof g === "string" && GROUP.test(g)))
    return `${url} needs "groups", the group ids it is asked for and no other repository is`;
  const taken = groups.filter((group) => PUBLIC_GROUP.test(group));
  if (taken.length)
    return `${url} cannot take ${taken.join(", ")}, which holds libraries of Google's repository and Maven Central`;
  if (Object.keys(rest).length) return `${url} has unknown keys: ${Object.keys(rest).join(", ")}`;
  return null;
}

/** @internal What is wrong with android.maven and android.mavenRepositories of a plugin's manifest. */
export function mavenProblems(entry: { maven?: unknown; mavenRepositories?: unknown }): string[] {
  const { maven, mavenRepositories } = entry;
  const problems: string[] = [];
  if (maven !== undefined && !Array.isArray(maven)) problems.push("android.maven must be a list");
  else
    for (const root of (maven ?? []) as unknown[]) {
      const version = typeof root === "string" && COORDINATE.test(root) ? root.split(":")[2] : undefined;
      if (!version || !parseVersion(version).version || /snapshot$/i.test(version))
        problems.push(
          `android.maven: ${JSON.stringify(root)} must be "group:artifact:version" with one released version`,
        );
    }
  if (mavenRepositories !== undefined && !Array.isArray(mavenRepositories))
    problems.push("android.mavenRepositories must be a list");
  else
    for (const repository of (mavenRepositories ?? []) as unknown[]) {
      const problem = repositoryProblem(repository);
      if (problem) problems.push(`android.mavenRepositories: ${problem}`);
    }
  return problems;
}

/** The repositories of several plugins, one entry per address. */
export function mergeRepositories(lists: MavenRepository[][]): MavenRepository[] {
  const merged = new Map<string, Set<string>>();
  for (const { url, groups = [] } of lists.flat()) {
    const address = url.endsWith("/") ? url : `${url}/`;
    merged.set(address, new Set([...(merged.get(address) ?? []), ...groups]));
  }
  return [...merged].map(([url, groups]) => ({ url, groups: [...groups].sort() }));
}
