import { describe, expect, test } from "bun:test";
import { enclosedCallContract, type EnclosedCallData } from "./enclosedCall";

const { open, seal, carries } = enclosedCallContract;
const call: EnclosedCallData = {
  method: "POST",
  headers: { Accept: "application/json", Authorization: "Bearer ann", "Content-Type": "application/json" },
  body: '{"text":"hi"}\n{"second":"line"}',
};

describe("a call enclosed in the text of another", () => {
  test("comes out as it went in, line breaks of its body and all", () => {
    expect(open(seal(call))).toEqual(call);
    expect(open(seal({ ...call, method: "GET", body: "" }))).toMatchObject({ method: "GET", body: "" });
    expect(open(seal({ ...call, body: "안녕 👋" }))).toMatchObject({ body: "안녕 👋" });
  });

  test("names no header but the ones a caller of its own server sends", () => {
    for (const name of ["X-Real-IP", "x-forwarded-for", "x-forwarded-host", "traceparent", "cookie", "host", "range"]) {
      const forged = { ...call, headers: { ...call.headers, [name]: "1" } };
      expect(carries(forged)).toBe(false);
      expect(open(seal(forged))).toBeNull();
    }
    expect(carries({ method: "POST", headers: { "Idempotency-Key": "k", "x-akan-session-tokens": "body" } })).toBe(
      true,
    );
  });

  test("is no call where the text is anything else", () => {
    const head = (over: object) => `${JSON.stringify({ method: "GET", headers: {}, ...over })}\n`;
    expect(open(head({}))).toEqual({ method: "GET", headers: {}, body: "" });
    for (const text of [
      "",
      "\n",
      "null\n",
      "[]\n",
      head({}).trim(),
      head({ method: "OPTIONS" }),
      head({ method: "DELETE" }),
      head({ method: "get" }),
      head({ method: undefined }),
      head({ headers: null }),
      head({ headers: ["accept"] }),
      head({ headers: { accept: 1 } }),
    ])
      expect(open(text)).toBeNull();
  });
});
