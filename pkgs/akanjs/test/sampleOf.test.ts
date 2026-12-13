import { describe, expect, test } from "bun:test";
import {
  CLIENT_VALUE,
  DEFAULT_VALUE,
  EXAMPLE_VALUE,
  Int,
  PrimitiveRegistry,
  PrimitiveScalar,
  SERVER_VALUE,
} from "akanjs/base";
import { ConstantRegistry, InputParser, via } from "akanjs/constant";
import { sampleOf } from "./sampleOf";

interface SampleNoteDoc {
  lines: string[];
}
class SampleNote extends PrimitiveScalar {
  static override refName = "SampleNote";
  static override [SERVER_VALUE]: SampleNoteDoc;
  static override [CLIENT_VALUE]: SampleNoteDoc;
  static override [DEFAULT_VALUE]: SampleNoteDoc = { lines: [] };
  static override [EXAMPLE_VALUE] = "# Example";
  static override validate(value: SampleNoteDoc) {
    return Array.isArray(value.lines);
  }
  static override parseValue(input: string | SampleNoteDoc): SampleNoteDoc {
    return typeof input === "string" ? { lines: input.split("\n") } : input;
  }
}
PrimitiveRegistry.register(SampleNote);

class SampleBlank extends PrimitiveScalar {
  static override refName = "SampleBlank";
  static override [DEFAULT_VALUE] = { lines: [] };
}
PrimitiveRegistry.register(SampleBlank);

const SampleNotePage = via((f) => ({ title: f(String), note: f(SampleNote), blank: f(SampleBlank) }));

const SampleLimited = via((f) => ({
  nickname: f(String, { default: "", maxlength: 20 }),
  code: f(String, { minlength: 120 }),
  password: f(String, { type: "password", minlength: 12 }),
  rating: f(Int, { min: 1, max: 5 }),
  tags: f([String], { minlength: 2, maxlength: 3 }),
}));

ConstantRegistry.buildScalar("sampleLimited", SampleLimited, { SampleLimited });

describe("sampleOf with limited fields", () => {
  test("samples values inside each field's limits, so the sample passes the server's input check", () => {
    const sampled = sampleOf(SampleLimited) as unknown as {
      nickname: string;
      code: string;
      password: string;
      rating: number;
      tags: string[];
    };
    expect(sampled.nickname.length).toBeLessThanOrEqual(20);
    expect(sampled.code).toHaveLength(120);
    expect(sampled.password).toHaveLength(12);
    expect(sampled.rating).toBe(1);
    expect(sampled.tags).toHaveLength(2);
    expect(InputParser.parse(SampleLimited, 0, JSON.parse(JSON.stringify(sampled)), { key: "data" })).toEqual(sampled);
  });
});

describe("sampleOf with a primitive the sample table does not know", () => {
  test("samples its example parsed as an argument would be, and falls back to a copy of its default", () => {
    const first = sampleOf(SampleNotePage) as unknown as { note: SampleNoteDoc; blank: SampleNoteDoc };
    const second = sampleOf(SampleNotePage) as unknown as { note: SampleNoteDoc; blank: SampleNoteDoc };
    expect(first.note).toEqual({ lines: ["# Example"] });
    expect(first.blank).toEqual({ lines: [] });
    expect(first.blank).not.toBe(second.blank);
  });

  test("so a required field of it purifies instead of throwing on a null", () => {
    expect(SampleNotePage.purify(sampleOf(SampleNotePage) as never)).not.toBeNull();
  });
});
