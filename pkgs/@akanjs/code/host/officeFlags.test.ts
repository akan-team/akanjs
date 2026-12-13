import { describe, expect, test } from "bun:test";
import { parseArgs } from "node:util";
import { OfficeFlags, officeFlags } from "./officeFlags";

describe("OfficeFlags", () => {
  test("parseArgs reads the short flags, repeats and defaults the table declares", () => {
    const { values } = parseArgs({
      args: ["-m", "anthropic/x", "-D", "a", "-D", "b", "-L", "tcp:9000", "--no-rpc-token"],
      options: OfficeFlags.parseOptions(),
    });
    expect(values.model).toBe("anthropic/x");
    expect(values["add-dir"]).toEqual(["a", "b"]);
    expect(values["rpc-listen"]).toBe("tcp:9000");
    expect(values["no-rpc-token"]).toBe(true);
    expect(values.profile).toBe("office");
    expect(values.json).toBe(false);
  });

  test("the usage lists every flag but the hidden ones", () => {
    const usage = OfficeFlags.usage();
    for (const flag of officeFlags) expect(usage.includes(`--${flag.name}`)).toBe(!("hidden" in flag && flag.hidden));
  });
});
