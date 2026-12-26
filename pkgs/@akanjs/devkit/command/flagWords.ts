import type { Command } from "commander";

//? What a person writes for yes or no is the flag's value, to be refused by name: `--live no` read as `--live` and an
//? argument `no` would turn on what it was meant to turn off.
const yesOrNo = /^(true|false|yes|no|on|off|1|0)$/i;

//* commander gives a flag with an optional value whatever word follows it, so `--fix shop` would read `shop` as the
//* value. Each such flag is respelled `--fix=<value>`, `true` where no value was given, and takes no other word.
export const spellFlagValues = (command: Command, words: readonly string[]) => {
  const optionOf = (flag: string) => command.options.find(({ short, long }) => flag === short || flag === long);
  const spelled: string[] = [];
  const rest = [...words];
  for (let word = rest.shift(); word !== undefined; word = rest.shift()) {
    if (word === "--") return [...spelled, word, ...rest];
    const whole = optionOf(word);
    const glued = !whole && /^-[^-]./.test(word) ? word.slice(2) : "";
    const option = glued ? optionOf(word.slice(0, 2)) : whole;
    if (option?.required && !glued) spelled.push(word, ...rest.splice(0, 1));
    else if (!option?.optional) spelled.push(word);
    else if (glued === "true" || glued === "false") spelled.push(`${option.long}=${glued}`);
    else if (glued) {
      spelled.push(`${option.long}=true`);
      rest.unshift(`-${glued}`);
    } else spelled.push(`${option.long}=${rest[0] !== undefined && yesOrNo.test(rest[0]) ? rest.shift() : "true"}`);
  }
  return spelled;
};
