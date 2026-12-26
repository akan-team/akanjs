import { describe, expect, test } from "bun:test";
import {
  Any,
  Binary,
  dayjs,
  DEFAULT_VALUE,
  EXAMPLE_VALUE,
  Float,
  ID,
  ImageResult,
  Int,
  PrimitiveRegistry,
  PrimitiveScalar,
  Upload,
} from ".";

describe("PrimitiveRegistry", () => {
  test("registers and resolves default primitive scalars", () => {
    expect(PrimitiveRegistry.get("String")).toBe(String);
    expect(PrimitiveRegistry.get("Boolean")).toBe(Boolean);
    expect(PrimitiveRegistry.get("Date")).toBe(Date);
    expect(PrimitiveRegistry.get("Int")).toBe(Int);
    expect(PrimitiveRegistry.get("Float")).toBe(Float);
    expect(PrimitiveRegistry.get("ID")).toBe(ID);
    expect(PrimitiveRegistry.get("Any")).toBe(Any);
    expect(PrimitiveRegistry.get("Binary")).toBe(Binary);
    expect(PrimitiveRegistry.get("Upload")).toBe(Upload);
    expect(PrimitiveRegistry.get("ImageResult")).toBe(ImageResult);

    expect(PrimitiveRegistry.getName(Int)).toBe("Int");
    expect(PrimitiveRegistry.has(Float)).toBe(true);
    expect(PrimitiveRegistry.hasName("ID")).toBe(true);
    expect(PrimitiveRegistry.getNames()).toEqual([
      "Int",
      "Float",
      "ID",
      "Any",
      "Binary",
      "Upload",
      "ByteStream",
      "ImageResult",
      "String",
      "Boolean",
      "Date",
    ]);
    expect(PrimitiveRegistry.getAll()).toContain(String);
  });

  test("lets a re-evaluated scalar replace its earlier registration", () => {
    class TestScalar extends PrimitiveScalar {
      static override refName = "TestScalar";
    }

    PrimitiveRegistry.register(TestScalar);
    PrimitiveRegistry.register(TestScalar);
    expect(PrimitiveRegistry.get("TestScalar")).toBe(TestScalar);

    class ReplacementScalar extends PrimitiveScalar {
      static override refName = "TestScalar";
    }

    PrimitiveRegistry.register(ReplacementScalar);
    expect(PrimitiveRegistry.get("TestScalar")).toBe(ReplacementScalar);
    expect(PrimitiveRegistry.getName(ReplacementScalar)).toBe("TestScalar");
    expect(PrimitiveRegistry.getName(TestScalar)).toBe("TestScalar");
    expect(PrimitiveRegistry.getNames().filter((name) => name === "TestScalar")).toHaveLength(1);
  });

  test("throws for missing primitive lookups", () => {
    class MissingScalar extends PrimitiveScalar {
      static override refName = "MissingScalar";
    }

    expect(() => PrimitiveRegistry.get("MissingScalar")).toThrow("Scalar MissingScalar not found");
    expect(() => PrimitiveRegistry.getName(MissingScalar)).toThrow("Scalar");
  });
});

describe("primitive scalars", () => {
  test("parses, serializes, and validates Int values", () => {
    expect(Int.validate(1)).toBe(true);
    expect(Int.validate(1.5)).toBe(false);
    expect(Int.validate(Number.MAX_SAFE_INTEGER + 1)).toBe(false);
    expect(Int.parseValue("42")).toBe(42);
    expect(Int.serializeValue(42)).toBe(42);
    expect(Int._parse("42")).toBe(42);
    expect(Int._serialize(42)).toBe(42);
    expect(Int._parse(null, { optional: true })).toBeUndefined();
    expect(() => Int._parse(1.5)).toThrow("Invalid Int value: 1.5");
    expect(() => Int._serialize(null)).toThrow("Required Int value: null");
  });

  test("parses, serializes, and validates Float values", () => {
    expect(Float.validate(1.5)).toBe(true);
    expect(Float.validate(Number.POSITIVE_INFINITY)).toBe(false);
    expect(Float.parseValue("3.14")).toBe(3.14);
    expect(Float.serializeValue(3.14)).toBe(3.14);
    expect(Float._parse("3.14")).toBe(3.14);
    expect(Float._serialize(3.14)).toBe(3.14);
    expect(() => Float._parse("NaN")).toThrow("Invalid Float value: NaN");
  });

  test("validates ID values", () => {
    expect(ID.validate("1234567890abcdef12345678")).toBe(true);
    expect(ID.validate("123")).toBe(false);
    expect(ID.validate("not-a-valid-object-id")).toBe(false);
    expect(ID._parse("")).toBe("");
    expect(ID._serialize("")).toBe("");
    expect(ID.parseValue(1234567890 as never)).toBe("1234567890");
    expect(ID.serializeValue("1234567890abcdef12345678")).toBe("1234567890abcdef12345678");
    expect(() => ID._parse("not-a-valid-object-id")).toThrow("Invalid ID value: not-a-valid-object-id");
  });

  test("adds scalar helpers to String, Boolean, and Date constructors", () => {
    expect(String.refName).toBe("String");
    expect(String[DEFAULT_VALUE]).toBe("");
    expect(String[EXAMPLE_VALUE]).toBe("String");
    expect(String._parse(123 as never)).toBe("123");
    expect(String._serialize("akan")).toBe("akan");

    expect(Boolean.refName).toBe("Boolean");
    expect(Boolean[DEFAULT_VALUE]).toBe(false);
    expect(Boolean[EXAMPLE_VALUE]).toBe(true);
    expect(Boolean._parse(1 as never)).toBe(true);
    expect(Boolean._serialize(false)).toBe(false);

    const parsedDate = Date._parse("2025-01-01T00:00:00.000Z" as never);
    expect(dayjs.isDayjs(parsedDate)).toBe(true);
    expect(parsedDate.toISOString()).toBe("2025-01-01T00:00:00.000Z");
    expect(Date._serialize(parsedDate)).toEqual(new Date("2025-01-01T00:00:00.000Z"));
    expect(() => Date._parse("invalid-date" as never)).toThrow("Invalid Date value: Invalid Date");
  });

  test("pins the Date example to a fixed instant so a server render and a hydration agree", () => {
    expect(Date[EXAMPLE_VALUE].toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });

  test("parses boolean wire spellings sent as text", () => {
    expect(Boolean._parse("true")).toBe(true);
    expect(Boolean._parse("false")).toBe(false);
    expect(Boolean._parse("1")).toBe(true);
    expect(Boolean._parse("0")).toBe(false);
    expect(Boolean._parse("True")).toBe(true);
    expect(Boolean._serialize("true")).toBe(true);
    expect(() => Boolean._parse("")).toThrow("Invalid Boolean value: ");
    expect(() => Boolean._parse("yes")).toThrow("Invalid Boolean value: yes");
  });

  test("exposes default metadata for object-like primitives", () => {
    expect(Any.refName).toBe("Any");
    expect(Any[DEFAULT_VALUE]).toBeNull();
    expect(Any[EXAMPLE_VALUE]).toEqual({});

    expect(Upload.refName).toBe("Upload");
    expect(Upload[DEFAULT_VALUE]).toBeNull();
    expect(Upload[EXAMPLE_VALUE]).toBe("FileUpload");
    expect(new Upload().__TEMP_TYPE__).toBe("Upload");
  });
});

describe("Binary", () => {
  test("serializes bytes to base64 and parses them back", () => {
    const bytes = new Uint8Array([2, 148, 1, 2, 63]);
    const wire = Binary._serialize(bytes);

    expect(wire).toBe("ApQBAj8=");
    expect([...(Binary._parse(wire) as Uint8Array)]).toEqual([2, 148, 1, 2, 63]);
  });

  test("passes bytes through unchanged, which is what a binary frame hands it", () => {
    const bytes = new Uint8Array([1, 2, 3]);
    expect(Binary._parse(bytes)).toBe(bytes);
  });

  test("round-trips a payload past the argument-stack limit of the browser fallback", () => {
    const bytes = new Uint8Array(300_000);
    for (let idx = 0; idx < bytes.length; idx += 1) bytes[idx] = idx % 256;
    const parsed = Binary._parse(Binary._serialize(bytes)) as Uint8Array;

    expect(parsed.length).toBe(bytes.length);
    expect(parsed[0]).toBe(0);
    expect(parsed[299_999]).toBe(bytes[299_999]);
  });

  test("codes the same base64 without a Buffer, as a browser bundle has none", () => {
    const bytes = new Uint8Array(70_000);
    for (let idx = 0; idx < bytes.length; idx += 1) bytes[idx] = (idx * 7) % 256;
    const encoded = Binary.toBase64(bytes);
    const holder = globalThis as { Buffer?: unknown };
    const buffer = holder.Buffer;
    holder.Buffer = undefined;
    try {
      expect(Binary.toBase64(bytes)).toBe(encoded);
      expect(Binary.fromBase64(encoded)).toEqual(bytes);
    } finally {
      holder.Buffer = buffer;
    }
  });

  test("reads every spelling of base64 a sender may use", () => {
    const hello = [104, 101, 108, 108, 111, 33, 33];
    for (const text of ["aGVsbG8hIQ==", "aGVsbG8hIQ", "aGVs\r\nbG8h\nIQ==\n"])
      expect([...(Binary._parse(text) as Uint8Array)]).toEqual(hello);
    for (const text of ["+/+/", "-_-_"]) expect([...(Binary._parse(text) as Uint8Array)]).toEqual([251, 255, 191]);
    expect((Binary._parse("") as Uint8Array).length).toBe(0);
  });

  test("refuses text that is not base64, without repeating it", () => {
    const png = "iVBORw0KGgo=";
    for (const text of [`data:image/png;base64,${png}`, "!!!", "ab cd", "aGVsbG8hI", "QQ=", "QQ==QQ==", "a=bc"])
      expect(() => Binary._parse(text)).toThrow("Invalid Binary value: the text is not base64");
  });

  test("reads a view that does not start at its buffer origin", () => {
    const view = new Uint8Array([9, 9, 1, 2, 3]).subarray(2);
    expect(Binary._serialize(view)).toBe(Binary._serialize(new Uint8Array([1, 2, 3])));
  });

  test("refuses a value that is neither bytes nor base64", () => {
    expect(() => Binary._serialize(42 as never)).toThrow("Invalid Binary value");
  });
});

describe("ImageResult", () => {
  const data = ImageResult[EXAMPLE_VALUE].data;

  test("accepts padded base64 in one of the image types a model reads, with or without a caption", () => {
    expect(ImageResult.validate({ data, mimeType: "image/png", caption: "plan" })).toBe(true);
    expect(ImageResult.validate({ data, mimeType: "image/webp" })).toBe(true);
    expect(ImageResult._parse({ data, mimeType: "image/jpeg" })).toEqual({ data, mimeType: "image/jpeg" });
  });

  test("refuses a data URL, wrapped or url-safe base64, and an image type a model cannot read", () => {
    expect(ImageResult.validate({ data: `data:image/png;base64,${data}`, mimeType: "image/png" })).toBe(false);
    expect(ImageResult.validate({ data: `${data.slice(0, 40)}\n${data.slice(40)}`, mimeType: "image/png" })).toBe(
      false,
    );
    expect(ImageResult.validate({ data: "ab-_", mimeType: "image/png" })).toBe(false);
    expect(ImageResult.validate({ data: "abc", mimeType: "image/png" })).toBe(false);
    expect(ImageResult.validate({ data, mimeType: "image/svg+xml" as never })).toBe(false);
    expect(() => ImageResult._parse("not an image" as never)).toThrow("Invalid ImageResult value");
  });

  test("shows every agent but the MCP tool path the caption instead of the base64", () => {
    expect(ImageResult.agent.read({ data, mimeType: "image/png", caption: "plan" })).toEqual({
      mimeType: "image/png",
      caption: "plan",
    });
    expect(ImageResult.agent.read({ data, mimeType: "image/png" })).toEqual({ mimeType: "image/png" });
  });
});

describe("built-in primitive wire knowledge", () => {
  test("declares the JSON schema of every built-in", () => {
    const schemas = Object.fromEntries(
      PrimitiveRegistry.getAll().map((scalar) => [PrimitiveRegistry.getName(scalar), scalar.jsonSchema]),
    );
    expect(schemas).toMatchObject({
      String: { type: "string" },
      Boolean: { type: "boolean" },
      Date: { type: "string", format: "date-time" },
      Int: { type: "integer" },
      Float: { type: "number" },
      ID: { type: "string" },
      Any: {},
      Binary: { type: "string", contentEncoding: "base64" },
      Upload: { type: "string", format: "binary" },
      ByteStream: { type: "string", format: "binary" },
    });
    expect(new RegExp(ID.pattern).test(ID[EXAMPLE_VALUE])).toBe(true);
    expect(ID.validate("1234567890abcdef1234567")).toBe(false);
  });

  test("tells a JSON value of the right type from a spelling of it", () => {
    expect(String.isWireValue("a")).toBe(true);
    expect(String.isWireValue(1)).toBe(false);
    expect(ID.isWireValue("not hex")).toBe(true);
    expect(ID.isWireValue(1)).toBe(false);
    expect(Int.isWireValue(1.5)).toBe(true);
    expect(Int.isWireValue("1")).toBe(false);
    expect(Float.isWireValue(Number.POSITIVE_INFINITY)).toBe(true);
    expect(Float.isWireValue("1.5")).toBe(false);
    expect(Boolean.isWireValue(false)).toBe(true);
    expect(Boolean.isWireValue("true")).toBe(false);
    for (const value of ["2026-01-01", 0, new Date(0), dayjs(0)]) expect(Date.isWireValue(value)).toBe(true);
    expect(Date.isWireValue(true)).toBe(false);
    for (const open of [Any, Binary, Upload, ImageResult]) expect(open.isWireValue).toBeUndefined();
  });
});
