import { describe, expect, test } from "bun:test";
import { enclosedCallContract, type EnclosedCallData } from "./enclosedCall";

const { open, seal, carries, addressOf, calledAt, moveTo, moveIn } = enclosedCallContract;
const call: EnclosedCallData = {
  headers: { Accept: "application/json", Authorization: "Bearer ann", "Content-Type": "application/json" },
  body: '{"text":"hi"}\n{"second":"line"}',
};

describe("a call enclosed in the text of another", () => {
  test("comes out as it went in, line breaks of its body and all", () => {
    expect(open(seal(call))).toEqual(call);
    expect(open(seal({ headers: {}, body: "" }))).toEqual({ headers: {}, body: "" });
    expect(open(seal({ ...call, body: "안녕 👋" }))).toMatchObject({ body: "안녕 👋" });
  });

  test("names no header but the ones a caller of its own server sends", () => {
    for (const name of ["X-Real-IP", "x-forwarded-for", "x-forwarded-host", "traceparent", "cookie", "host", "range"]) {
      const forged = { ...call, headers: { ...call.headers, [name]: "1" } };
      expect(carries("POST", forged.headers)).toBe(false);
      expect(open(seal(forged))).toBeNull();
    }
    expect(carries("POST", { "Idempotency-Key": "k", "x-akan-session-tokens": "body" })).toBe(true);
    for (const method of ["DELETE", "OPTIONS", "get", ""]) expect(carries(method, {})).toBe(false);
  });

  test("is no call where the text is anything else", () => {
    for (const text of ["", "\n", "null\n", "[]\n", "{}", '{"accept":1}\n', '{"accept":null}\n', '["accept"]\n'])
      expect(open(text)).toBeNull();
  });

  test("is asked for at an address that names its method and its own address", () => {
    const address = addressOf("https://api.test/api", "GET", "https://api.test/api/room/a%2Fb?page=3");
    expect(address).toBe("https://api.test/api/_akan/call/GET/room/a%2Fb?page=3");
    expect(calledAt(new URL(address).pathname)).toEqual({ method: "GET", pathname: "/api/room/a%2Fb" });
    expect(calledAt("/apps/shop/api/_akan/call/POST/order")).toEqual({
      method: "POST",
      pathname: "/apps/shop/api/order",
    });
    expect(calledAt(addressOf("", "GET", "/room"))).toEqual({ method: "GET", pathname: "/room" });
    for (const path of ["/api/room/1", "/api/_akan/call", "/api/_akan/call/GET", "/api/_akan/call/DELETE/room/1"])
      expect(calledAt(path)).toBeNull();
  });

  test("is told in words where it was moved", () => {
    const move = { status: 303, location: "/api/file?name=a b" };
    expect(moveIn(moveTo(move))).toEqual(move);
    for (const word of [null, ...Object.values(enclosedCallContract.words)]) expect(moveIn(word)).toBeNull();
  });
});
