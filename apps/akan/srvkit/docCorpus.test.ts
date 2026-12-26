import { afterAll, describe, expect, test } from "bun:test";
import path from "node:path";
import { DocCorpus } from "./docCorpus";
import { writeDocCorpus } from "./docCorpus.spec";

/**
 * Read against the real generated corpus rather than a fixture, because what this parser is coupled to is the
 * exact header `generateLlms.ts` writes. A fixture would keep passing after the generator changed shape, which is
 * the one failure worth catching here.
 */
const corpus = await writeDocCorpus();
afterAll(corpus.remove);
const entries = await new DocCorpus().entries();

describe("DocCorpus", () => {
  test("reads every generated page", () => {
    expect(entries.length).toBeGreaterThan(100);
    expect(new Set(entries.map((entry) => entry.href)).size).toBe(entries.length);
  });

  test("fills every header field the generator writes", () => {
    expect(entries.filter((entry) => !entry.title)).toEqual([]);
    expect(entries.filter((entry) => !entry.section)).toEqual([]);
    expect(entries.filter((entry) => !entry.priority)).toEqual([]);
    // The four sections the docs app is organized into; a fifth means the scalar's enum is now out of date.
    expect([...new Set(entries.map((entry) => entry.section))].sort()).toEqual([
      "cheatsheet",
      "conventions",
      "docs",
      "references",
    ]);
    expect([...new Set(entries.map((entry) => entry.priority))].sort()).toEqual(["P0", "P1", "P2"]);
  });

  test("summarizes with prose rather than with the title again", () => {
    // `## Content` opens with a heading that repeats the page title, the one thing a list result already shows.
    expect(entries.filter((entry) => !entry.summary)).toEqual([]);
    expect(entries.filter((entry) => entry.summary === entry.title)).toEqual([]);
    const signal = entries.find((entry) => entry.href === "/references/akanjs/signal");
    expect(signal?.summary).toContain("declares the API boundary around a service");
    const sessions = entries.find((entry) => entry.href === "/cheatsheet/general/session");
    expect(sessions?.summary).toContain("opens a session");
  });

  test("keeps the full page as the body, each sample where the page shows it", () => {
    const { body = "" } = entries.find((entry) => entry.href === "/cheatsheet/general/session") ?? {};
    const places = ["## Content", "### Keeping A Session Alive", "<Auth.User />", "### Cookie-Only Sessions"];
    const at = places.map((text) => body.indexOf(text));
    expect(at).not.toContain(-1);
    expect(at).toEqual(at.toSorted((a, b) => a - b));
  });

  test("shows a sample as it stands after its change, without the marks the site draws it by", () => {
    expect(entries.filter(({ body }) => body.includes("[!code")).map(({ href }) => href)).toEqual([]);
    const relation = entries.find((entry) => entry.href === "/docs/tutorials/relation");
    expect(relation?.body).toContain(".query((statuses, serveType, q) => ({");
    expect(relation?.body).not.toContain(".query((statuses, q) => ({");
  });

  test("serves an empty corpus rather than throwing when the docs were never generated", async () => {
    process.env.AKAN_APP_DIR = path.join(import.meta.dir, "no-such-app");
    try {
      expect(await new DocCorpus().entries()).toEqual([]);
    } finally {
      process.env.AKAN_APP_DIR = corpus.appDir;
    }
  });
});
