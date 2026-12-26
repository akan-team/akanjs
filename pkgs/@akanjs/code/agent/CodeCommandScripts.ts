const sedAddress = String.raw`(?:\d+(?:~\d+)?|\$|/(?:[^/\\\n[]|\\.|\[[^\]/\n]+\])*/[IM]*)`;
const sedPrefix = new RegExp(String.raw`^[\s;]*(?:${sedAddress}(?:\s*,\s*(?:${sedAddress}|[+~]\d+))?)?\s*!?\s*`);

const delimited = (text: string, delimiter: string): string | undefined => {
  let at = 0;
  while (at < text.length && text[at] !== delimiter) at += text[at] === "\\" ? 2 : 1;
  return at < text.length ? text.slice(0, at) : undefined;
};

export class CodeCommandScripts {
  //? GNU sed runs programs (`e`, `s///e`) and writes files (`w`, `s///w`) from its script, so only known steps pass.
  static sedOnlyFilters(script: string): boolean {
    let rest = script;
    while (rest.trim()) {
      const prefix = sedPrefix.exec(rest)?.[0] ?? "";
      rest = rest.slice(prefix.length);
      const step = rest[0];
      if (step === undefined) return false;
      rest = rest.slice(1);
      if (step === "{" || step === "}") continue;
      if (step === "s" || step === "y") {
        const delimiter = rest[0] ?? "";
        if (!delimiter || /[\s\\\w]/.test(delimiter)) return false;
        const from = delimited(rest.slice(1), delimiter);
        //? BSD sed reads a delimiter inside `[…]` as part of the set and GNU sed does not, so neither reading is sure.
        if (from === undefined || from.lastIndexOf("[") > from.lastIndexOf("]")) return false;
        const to = delimited(rest.slice(from.length + 2), delimiter);
        if (to === undefined) return false;
        rest = rest.slice(from.length + to.length + 3).replace(/^[gpiIMm\d]*/, "");
      } else if (/[qQ]/.test(step)) rest = rest.replace(/^\s*\d*/, "");
      else if (/[aic]/.test(step)) return !rest.includes("\n");
      else if (!/[=dDgGhHnNpPxlz]/.test(step)) return false;
      if (rest && !/^\s*(?:[;}\n]|$)/.test(rest)) return false;
    }
    return true;
  }

  //? awk starts programs with `system`, `getline` and a pipe behind `print`, writes with `>`, and gawk calls by `@name`.
  static awkOnlyFilters(program: string): boolean {
    if (/system|getline|@/.test(program)) return false;
    const print = program.search(/print/);
    return print < 0 || !/[|>]/.test(program.slice(print).replaceAll("||", ""));
  }
}
