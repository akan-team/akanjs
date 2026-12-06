import { afterEach, describe, expect, test } from "bun:test";
import { HostContext } from "./hostContext";
import type { SignalContext } from "./signalContext";

const token = "a".repeat(64);
const sealed = (value: unknown, by = token, base: Record<string, string> = {}) => {
  const headers = new Headers(base);
  HostContext.seal(headers, by, value);
  return headers;
};
const httpContext = (headers: Headers) =>
  ({ transport: "http", getHttpContext: () => ({ req: new Request("http://app/api", { headers }) }) }) as never;
const socketContext = (host: unknown) =>
  ({ transport: "websocket", getWebSocketContext: () => ({ ws: { data: { host } } }) }) as never as SignalContext;

afterEach(() => {
  delete process.env.AKAN_HOST_TOKEN;
});

describe("HostContext", () => {
  test("reads what its host sealed, non-ASCII included, on a request and on a socket's handshake", () => {
    process.env.AKAN_HOST_TOKEN = token;
    const caller = { userId: "u1", role: "member", nickname: "민선", scopes: ["read"] };
    expect(HostContext.read(sealed(caller))).toEqual(caller);
    expect(HostContext.of(httpContext(sealed(caller)))).toEqual(caller);
    expect(new HostContext().getArg(socketContext(caller))).toEqual(caller);
    expect(HostContext.of(socketContext(null))).toBeNull();
    expect(HostContext.of(socketContext(undefined))).toBeNull();
    expect(HostContext.read(sealed("guest"))).toBe("guest");
  });

  test("reads nothing without this process's own token, whatever the caller sent", () => {
    const caller = { role: "admin" };
    expect(HostContext.read(sealed(caller))).toBeNull();
    process.env.AKAN_HOST_TOKEN = token;
    expect(HostContext.read(sealed(caller, "b".repeat(64)))).toBeNull();
    expect(HostContext.read(sealed(caller, token.slice(1)))).toBeNull();
    expect(HostContext.read(sealed(caller, ""))).toBeNull();
    const unsigned = sealed(caller);
    unsigned.delete(HostContext.tokenHeader);
    expect(HostContext.read(unsigned)).toBeNull();
  });

  test("reads none for a value that is not JSON or is null", () => {
    process.env.AKAN_HOST_TOKEN = token;
    const broken = sealed({ role: "admin" });
    broken.set(HostContext.valueHeader, "%%%");
    expect(HostContext.read(broken)).toBeNull();
    expect(HostContext.read(sealed(null))).toBeNull();
  });

  test("strip drops every header under the host's names and keeps the rest", () => {
    const headers = sealed({ role: "admin" }, token, {
      "x-akan-host-role": "admin",
      "x-akan-child-idx": "0",
      cookie: "a=1",
    });
    HostContext.strip(headers);
    expect([...headers.keys()].sort()).toEqual(["cookie", "x-akan-child-idx"]);
  });
});
