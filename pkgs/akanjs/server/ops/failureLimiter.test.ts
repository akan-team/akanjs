import { describe, expect, test } from "bun:test";
import { FailureLimiter } from "./failureLimiter";

describe("FailureLimiter", () => {
  test("counts the addresses of one IPv6 network together and an IPv4 address on its own", () => {
    const failures = new FailureLimiter({ limit: 2 });
    failures.fail("2001:db8:1:2::a");
    failures.fail("2001:db8:1:2:ffff:1:2:3");
    expect(failures.blocked("2001:db8:1:2::b")).toBe(true);
    expect(failures.blocked("2001:db8:1:3::a")).toBe(false);

    failures.fail("203.0.113.9");
    failures.fail("::ffff:203.0.113.9");
    expect(failures.blocked("203.0.113.9")).toBe(true);
    expect(failures.blocked("203.0.113.10")).toBe(false);
  });
});
