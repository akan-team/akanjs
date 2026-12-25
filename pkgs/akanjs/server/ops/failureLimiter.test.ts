import { describe, expect, setSystemTime, spyOn, test } from "bun:test";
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

  test("lets an address go once its minute has passed, though the machine's clock was set back", () => {
    const failures = new FailureLimiter({ limit: 1 });
    const started = performance.now();
    const clock = spyOn(performance, "now").mockReturnValue(started);
    try {
      failures.fail("203.0.113.9");
      setSystemTime(new Date(Date.now() - 3_600_000));
      clock.mockReturnValue(started + 59_000);
      expect(failures.blocked("203.0.113.9")).toBe(true);
      clock.mockReturnValue(started + 61_000);
      expect(failures.blocked("203.0.113.9")).toBe(false);
    } finally {
      setSystemTime();
      clock.mockRestore();
    }
  });
});
