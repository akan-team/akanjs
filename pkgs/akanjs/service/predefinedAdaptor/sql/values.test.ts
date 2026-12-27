import { describe, expect, test } from "bun:test";
import { SqliteDialect } from "./dialect/sqlite";
import { inlineParams, jsonPath, toPostgresSql } from "./values";

describe("a path in SQLite's JSON functions", () => {
  test("a name SQLite reads as it stands is not quoted, so the text of an index on it stays", () => {
    for (const path of ["status", "place.city", "votes.좋아요", "votes.plain_key-1", "votes.a b", "votes.it's"])
      expect(jsonPath(path)).toBe(`$.${path}`);
    expect(new SqliteDialect().extract("votes.it's")).toBe(`json_extract("_doc", '$.votes.it''s')`);
  });

  test("one it would read as something else is", () => {
    expect(jsonPath('votes.k"q\\')).toBe('$.votes."k\\u0022q\\u005c"');
    expect(jsonPath("votes.a\nb")).toBe('$.votes."a\\nb"');
    expect(jsonPath("votes.")).toBe('$.votes.""');
    expect(jsonPath(["votes", "a.b"])).toBe('$.votes."a.b"');
    expect(jsonPath(["votes", "k[0]"])).toBe('$.votes."k[0]"');
    expect(jsonPath(["votes", "plain"])).toBe("$.votes.plain");
  });

  test("a path written out may ask SQLite for an item of a list", () => {
    expect(jsonPath("place.tags[0]")).toBe("$.place.tags[0]");
    expect(jsonPath(["place", "tags", 0, "a"])).toBe("$.place.tags[0].a");
  });
});

describe("a statement's placeholders", () => {
  test("a ? in a text, a name, a comment or a body is not one", () => {
    const sql = `SELECT '{votes,Really?}', "a?b", ?, 'it''s ?' -- what's ?\n, E'it\\'s ?', $f$ it's ? $f$, ? /* don't ? */`;
    expect(toPostgresSql(sql, [1, 2])).toEqual({
      sql: `SELECT '{votes,Really?}', "a?b", $1, 'it''s ?' -- what's ?\n, E'it\\'s ?', $f$ it's ? $f$, $2 /* don't ? */`,
      params: [1, 2],
    });
    expect(inlineParams(sql, ["it's ?", 2])).toContain(`"a?b", 'it''s ?', 'it''s ?' -- what's ?\n, E'it\\'s ?'`);
  });

  test("nor is a $name in one", () => {
    expect(toPostgresSql(`SELECT '{votes,$x}', $x, "$y", $y::text, $x`, [{ x: 1, y: 2 }])).toEqual({
      sql: `SELECT '{votes,$x}', $1, "$y", $2::text, $3`,
      params: [1, 2, 1],
    });
  });
});
