import type { Finding } from "./DependencyAudit";

export interface NativePackage {
  ecosystem: "crates.io" | "Maven";
  name: string;
  version: string;
}

interface OsvBatch {
  results: { vulns?: { id: string }[]; next_page_token?: string }[];
}

interface OsvAdvisory {
  id: string;
  summary?: string;
  withdrawn?: string;
  aliases?: string[];
  affected?: { package?: { name?: string }; database_specific?: { informational?: string | null } }[];
}

/** The advisories osv.dev has of the crates and the Android libraries every native app is built with. */
export class NativeLockAudit {
  static readonly #api = "https://api.osv.dev/v1";
  static readonly #batchSize = 500;
  readonly #packages: NativePackage[];

  constructor(cargoLock: string, mavenLock: string) {
    this.#packages = [...NativeLockAudit.#crates(cargoLock), ...NativeLockAudit.#libraries(mavenLock)];
  }

  get packages(): readonly NativePackage[] {
    return this.#packages;
  }

  static #crates(cargoLock: string): NativePackage[] {
    const { package: crates = [] } = Bun.TOML.parse(cargoLock) as {
      package?: { name: string; version: string; source?: string }[];
    };
    return crates.flatMap(({ name, version, source }) =>
      source ? [{ ecosystem: "crates.io" as const, name, version }] : [],
    );
  }

  static #libraries(mavenLock: string): NativePackage[] {
    const { artifacts } = JSON.parse(mavenLock) as { artifacts: Record<string, unknown> };
    return Object.keys(artifacts).map((coordinate) => {
      const [group, artifact, version] = coordinate.split(":");
      if (!group || !artifact || !version)
        throw new Error(`the Maven lock names "${coordinate}", which has no version`);
      return { ecosystem: "Maven", name: `${group}:${artifact}`, version };
    });
  }

  async findings(): Promise<Finding[]> {
    const advisories = new Map<string, Promise<OsvAdvisory>>();
    const found: Promise<Finding | null>[] = [];
    for (let from = 0; from < this.#packages.length; from += NativeLockAudit.#batchSize) {
      const batch = this.#packages.slice(from, from + NativeLockAudit.#batchSize);
      const { results } = await NativeLockAudit.#ask<OsvBatch>("querybatch", {
        queries: batch.map(({ ecosystem, name, version }) => ({ package: { ecosystem, name }, version })),
      });
      if (results.length !== batch.length) throw new Error("osv.dev did not answer for every package");
      for (const [index, { vulns = [], next_page_token }] of results.entries()) {
        const asked = batch[index] as NativePackage;
        if (next_page_token) throw new Error(`osv.dev has more advisories of ${asked.name} than it sent`);
        const ids = new Set(vulns.map(({ id }) => id));
        for (const id of ids) {
          const advisory = advisories.get(id) ?? NativeLockAudit.#ask<OsvAdvisory>(`vulns/${id}`);
          advisories.set(id, advisory);
          found.push(advisory.then((answer) => NativeLockAudit.#findingOf(asked, answer, ids)));
        }
      }
    }
    return (await Promise.all(found)).filter((finding) => finding !== null);
  }

  //? RustSec files an unmaintained or unsound crate beside the vulnerabilities, marked as informational, and names no
  //? severity for most: a notice is printed, and whatever is none counts as high.
  static #findingOf({ name, version }: NativePackage, advisory: OsvAdvisory, ids: Set<string>): Finding | null {
    if (advisory.withdrawn) return null;
    //? GitHub's copy of a RustSec advisory does not say that it is a notice.
    if (advisory.aliases?.some((alias) => alias.startsWith("RUSTSEC-") && ids.has(alias))) return null;
    const affected = advisory.affected?.find((item) => item.package?.name === name);
    const informational = affected?.database_specific?.informational;
    return {
      id: advisory.id,
      package: name,
      severity: informational ? "low" : "high",
      title: `${informational ? `(${informational}) ` : ""}${advisory.summary ?? ""}`.trim(),
      ranges: [],
      side: "runtime",
      versions: [version],
      via: [],
    };
  }

  static async #ask<Answer>(resource: string, body?: unknown): Promise<Answer> {
    const res = await fetch(`${NativeLockAudit.#api}/${resource}`, {
      ...(body === undefined ? {} : { method: "POST", body: JSON.stringify(body) }),
      headers: { "content-type": "application/json" },
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`osv.dev answered ${res.status} to ${resource}`);
    return (await res.json()) as Answer;
  }
}
