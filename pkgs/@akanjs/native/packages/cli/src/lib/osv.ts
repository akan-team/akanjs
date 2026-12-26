import { printable } from "./log.ts";
import { compareVersions } from "./maven-version.ts";

/** As osv.dev names it; `library` is how the lock does. */
export interface PublicLibrary {
  library: string;
  ecosystem: "Maven" | "SwiftURL";
  name: string;
  version: string;
}

export interface KnownProblem {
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
export async function knownProblems(libraries: PublicLibrary[], fetcher: typeof fetch): Promise<KnownProblem[] | null> {
  const ask = async <Answer>(resource: string, init: RequestInit = {}): Promise<Answer> => {
    const answer = await fetcher(`${API}/${resource}`, { ...init, signal: AbortSignal.timeout(20_000) });
    if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
    return (await answer.json()) as Answer;
  };
  const queries = libraries.map(({ ecosystem, name, version }) => ({ package: { ecosystem, name }, version }));
  try {
    const { results } = queries.length
      ? await ask<{ results: { vulns?: { id: string }[] }[] }>("querybatch", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ queries }),
        })
      : { results: [] };
    const found = libraries.flatMap((library, i) => (results[i]?.vulns ?? []).map(({ id }) => ({ id, library })));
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
        library: library.library,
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

function firstFix({ affected = [] }: Advisory, { name, version }: PublicLibrary): string | undefined {
  const fixes = affected
    .filter((entry) => entry.package?.name === name)
    .flatMap(({ ranges = [] }) => ranges.flatMap(({ events = [] }) => events.flatMap(({ fixed }) => fixed ?? [])));
  return fixes.filter((fixed) => compareVersions(fixed, version) > 0).sort(compareVersions)[0];
}
