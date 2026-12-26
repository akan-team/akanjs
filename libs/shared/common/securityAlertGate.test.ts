import { describe, expect, it } from "bun:test";

import { SecurityAlertGate } from "./securityAlertGate";

describe("SecurityAlertGate", () => {
  const window = SecurityAlertGate.windowMs;

  it("lets one alert per kind and subject through a window and counts what it held back", () => {
    const gate = new SecurityAlertGate();
    expect(gate.admit("refreshReuse", "user:a", 0)).toEqual({ isAdmitted: true, heldNum: 0, crowdedNum: 0 });
    expect(gate.admit("refreshReuse", "user:a", 1_000)).toEqual({ isAdmitted: false, heldNum: 1, crowdedNum: 0 });
    expect(gate.admit("refreshReuse", "user:a", 2_000)).toEqual({ isAdmitted: false, heldNum: 2, crowdedNum: 0 });
    expect(gate.admit("signinLocked", "user:a", 2_000)).toMatchObject({ isAdmitted: true });
    expect(gate.admit("refreshReuse", "user:a", window)).toEqual({ isAdmitted: true, heldNum: 2, crowdedNum: 0 });
    expect(gate.admit("refreshReuse", "user:a", window + 1)).toEqual({ isAdmitted: false, heldNum: 1, crowdedNum: 0 });
  });

  it("never lets one noisy subject spend another subject's slot", () => {
    const gate = new SecurityAlertGate();
    expect(gate.admit("signinLocked", "net:203.0.113.0/24", 0).isAdmitted).toBe(true);
    for (let at = 1; at < 50; at++) expect(gate.admit("signinLocked", "net:203.0.113.0/24", at).isAdmitted).toBe(false);
    expect(gate.admit("signinLocked", "admin:real", 60).isAdmitted).toBe(true);
  });

  it("keeps a kind's posts for real accounts when anonymous networks have used up theirs", () => {
    const gate = new SecurityAlertGate();
    const nets = Array.from({ length: 9 }, (_, idx) => gate.admit("forbiddenBurst", `net:203.0.${idx}.0/24`, idx));
    expect(nets.filter(({ isAdmitted }) => isAdmitted)).toHaveLength(SecurityAlertGate.kindPostNum);
    expect(gate.admit("forbiddenBurst", "user:prober", 20)).toEqual({ isAdmitted: true, heldNum: 0, crowdedNum: 0 });
    expect(gate.admit("forbiddenBurst", "unknown", 21).isAdmitted).toBe(false);
  });

  it("caps a kind at a handful of posts per window, then reports how many subjects it held back", () => {
    const gate = new SecurityAlertGate();
    const admitted = Array.from({ length: 20 }, (_, idx) => gate.admit("forbiddenBurst", `user:${idx}`, idx));
    expect(admitted.filter(({ isAdmitted }) => isAdmitted)).toHaveLength(SecurityAlertGate.kindPostNum);
    expect(gate.admit("forbiddenBurst", "user:3", 100).isAdmitted).toBe(false);
    expect(gate.admit("refreshReuse", "user:19", 100).isAdmitted).toBe(true);
    const next = gate.admit("forbiddenBurst", "user:19", window);
    expect(next).toEqual({ isAdmitted: true, heldNum: 0, crowdedNum: 20 - SecurityAlertGate.kindPostNum - 1 });
    expect(gate.admit("forbiddenBurst", "user:18", window + 10)).toEqual({
      isAdmitted: true,
      heldNum: 0,
      crowdedNum: 0,
    });
  });

  it("names a subject by account first, else by the caller's network", () => {
    expect(SecurityAlertGate.subjectOf({ admin: "a1", user: "u1", network: "198.51.100.0/24" })).toBe("admin:a1");
    expect(SecurityAlertGate.subjectOf({ user: "u1", network: "198.51.100.0/24" })).toBe("user:u1");
    expect(SecurityAlertGate.subjectOf({ network: "2001:db8:1::/48" })).toBe("net:2001:db8:1::/48");
    expect(SecurityAlertGate.subjectOf({})).toBe("unknown");
  });
});
