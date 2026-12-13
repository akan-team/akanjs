import { describe, expect, test } from "bun:test";
import { officeFlags } from "@akanjs/code/host";
import { getTargetMetas } from "@akanjs/devkit/commandDecorators";
import { CodeCommand } from "./code.command";

const camelOf = (kebab: string) => kebab.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
const cliOnly = new Set(["help", "version"]);

describe("akan code and akan-office flags", () => {
  test("every akan-office flag is an akan code option, under the same short flag where akan-office has one", () => {
    const [target] = getTargetMetas(CodeCommand);
    const options = new Map(
      (target?.args ?? []).flatMap((arg) =>
        "argsOption" in arg && arg.type === "Option" ? [[arg.name, arg.argsOption] as const] : [],
      ),
    );
    const mismatched = officeFlags
      .filter((flag) => !cliOnly.has(flag.name))
      .flatMap((flag) => {
        const negated = flag.name.startsWith("no-");
        const name = camelOf(negated ? flag.name.slice(3) : flag.name);
        const option = options.get(name);
        if (!option) return [`${flag.name}: no ${name} option`];
        if (negated && option.default !== true) return [`${flag.name}: ${name} does not default to true`];
        const short = option.flag ?? name.slice(0, 1).toLowerCase();
        if ("short" in flag && flag.short !== short)
          return [`${flag.name}: -${flag.short} here, -${short} in akan code`];
        return [];
      });
    expect(mismatched).toEqual([]);
  });
});
