import { printable } from "./log.ts";
import { compareVersions } from "./maven-version.ts";
import { keyOf, versionOf } from "./native-lock.ts";

export interface KnownProblem {
  /** "group:artifact:version", as the lock names it. */
  library: string;
  id: string;
  /** Empty when osv.dev gave the id and not its text. */
  summary: string;
  /** The first version after the locked one that is said to be free of it. */
  fixedIn?: string;
}

interface Advisory {
  id: string;
  summary?: string;
  withdrawn?: string;
  affected?: { package?: { name?: string }; ranges?: { events?: { fixed?: string }[] }[] }[];
}

const API = "https://api.osv.dev/v1";

/** The vulnerabilities osv.dev lists for these libraries; null when it did not answer. Names and versions are sent. */
export async function knownProblems(coordinates: string[], fetcher: typeof fetch): Promise<KnownProblem[] | null> {
  const ask = async <Answer>(resource: string, init: RequestInit = {}): Promise<Answer> => {
    const answer = await fetcher(`${API}/${resource}`, { ...init, signal: AbortSignal.timeout(20_000) });
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    return (await answer.json()) as Answer;
  };
  const queries = coordinates.map((library) => ({
    package: { ecosystem: "Maven", name: keyOf(library) },
    version: versionOf(library),
  }));
  try {
    const { results } = queries.length
      ? await ask<{ results: { vulns?: { id: string }[] }[] }>("querybatch", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ queries }),
        })
      : { results: [] };
    const found = results.flatMap(({ vulns = [] }, i) =>
      vulns.map(({ id }) => ({ id, library: coordinates[i] ?? "" })),
    );
    const ids = [...new Set(found.map(({ id }) => id))];
    const advisories = new Map(
      await Promise.all(
        ids.map(async (id) => [id, await ask<Advisory>(`vulns/${encodeURIComponent(id)}`).catch(() => null)] as const),
      ),
    );
    return found.flatMap(({ id, library }) => {
      const advisory = advisories.get(id);
      if (advisory?.withdrawn) return [];
      const fixedIn = advisory && firstFix(advisory, library);
      return {
        library,
        id: printable(id),
        summary: printable(advisory?.summary ?? ""),
        ...(fixedIn ? { fixedIn: printable(fixedIn) } : {}),
      };
    });
  } catch {
    //? A list that cannot be read must not keep an app from locking its libraries; the command says there was no answer.
    return null;
  }
}

function firstFix({ affected = [] }: Advisory, library: string): string | undefined {
  const fixes = affected
    .filter((entry) => entry.package?.name === keyOf(library))
    .flatMap(({ ranges = [] }) => ranges.flatMap(({ events = [] }) => events.flatMap(({ fixed }) => fixed ?? [])));
  return fixes.filter((fixed) => compareVersions(fixed, versionOf(library)) > 0).sort(compareVersions)[0];
}
