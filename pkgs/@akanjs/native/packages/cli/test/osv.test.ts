import { describe, expect, test } from "bun:test";
import { knownProblems, type PublicLibrary } from "../src/lib/osv.ts";

const NET = "org.example:net";
const maven = (name: string, version: string): PublicLibrary => ({
  library: `${name}:${version}`,
  ecosystem: "Maven",
  name,
  version,
});

const answering = (advisories: Record<string, object>, listed: Record<string, string[]>) => {
  const asked: { name: string; version: string }[] = [];
  const fetcher = (async (input: string, init?: RequestInit) => {
    if (!input.endsWith("/querybatch")) return Response.json(advisories[input.slice(input.lastIndexOf("/") + 1)]);
    const { queries } = JSON.parse(String(init?.body)) as { queries: { package: { name: string }; version: string }[] };
    asked.push(...queries.map(({ package: { name }, version }) => ({ name, version })));
    return Response.json({
      results: queries.map(({ package: { name } }) =>
        listed[name] ? { vulns: listed[name].map((id) => ({ id })) } : {},
      ),
    });
  }) as unknown as typeof fetch;
  return { fetcher, asked };
};

describe("known vulnerabilities", () => {
  test("names the library, the advisory and the first version after it that is fixed", async () => {
    const ranges = [{ events: [{ introduced: "0" }, { fixed: "1.17.6" }] }, { events: [{ fixed: "3.4.0" }] }];
    const { fetcher, asked } = answering(
      {
        "GHSA-1": { id: "GHSA-1", summary: "Reads too much", affected: [{ package: { name: NET }, ranges }] },
        "GHSA-2": { id: "GHSA-2", summary: "Was a mistake", withdrawn: "2026-01-01" },
      },
      { [NET]: ["GHSA-1", "GHSA-2"] },
    );
    expect(await knownProblems([maven(NET, "2.10.0"), maven("org.example:login", "1.0")], fetcher)).toEqual([
      { library: `${NET}:2.10.0`, id: "GHSA-1", summary: "Reads too much", fixedIn: "3.4.0" },
    ]);
    expect(asked).toEqual([
      { name: NET, version: "2.10.0" },
      { name: "org.example:login", version: "1.0" },
    ]);
  });

  test("an advisory whose text does not come keeps its id, and no text reaches the terminal with control characters", async () => {
    const { fetcher } = answering(
      { "GHSA-1": { id: "GHSA-1", summary: "Reads\u001b[1A\u001b[2K too much" } },
      { [NET]: ["GHSA-1", "GHSA-2"] },
    );
    const half = ((input: string, init?: RequestInit) =>
      input.endsWith("/GHSA-2")
        ? Promise.resolve(new Response("", { status: 503 }))
        : fetcher(input, init)) as unknown as typeof fetch;
    expect(await knownProblems([maven(NET, "1.0")], half)).toEqual([
      { library: `${NET}:1.0`, id: "GHSA-1", summary: "Reads[1A[2K too much" },
      { library: `${NET}:1.0`, id: "GHSA-2", summary: "" },
    ]);
  });

  test("an answer that does not come is told apart from an empty one, and nothing is asked about nothing", async () => {
    const silent = (() => Promise.reject(new Error("no network"))) as unknown as typeof fetch;
    expect(await knownProblems([maven(NET, "1.0")], silent)).toBeNull();
    const refusing = (async () => new Response("", { status: 503 })) as unknown as typeof fetch;
    expect(await knownProblems([maven(NET, "1.0")], refusing)).toBeNull();
    expect(await knownProblems([], silent)).toEqual([]);
  });
});
