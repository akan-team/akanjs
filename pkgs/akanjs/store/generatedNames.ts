import { capitalize, lowerlize, modelNames, sliceNames } from "akanjs/common";

/** Stands where a name has its model, so one table answers for every model. */
const mark = "§";
let table: Set<string> | null = null;

//? `orderId`, `orderView` and `orderEdit` are names of a model that no store generates, and an app's own states often.
const tableOf = () => {
  const { state, action } = sliceNames(mark);
  const names = [modelNames(mark), state, action].flatMap((group) => Object.values(group));
  return new Set([mark, ...names.filter((name) => !/§(Id|View|Edit)$/.test(name))]);
};

const isNamed = (name: string, suffixes: readonly string[]) => {
  const names = (table ??= tableOf());
  return ["", ...suffixes].some(
    (suffix) => name.endsWith(capitalize(suffix)) && names.has(name.slice(0, name.length - suffix.length)),
  );
};

/** The models among `suffixesOf`, each with its slices' suffixes, that `key` can be generated from, by its name alone. */
export const generatorsOf = (key: string, suffixesOf: ReadonlyMap<string, readonly string[]>): string[] => {
  const cuts = [...key].flatMap((char, at) => (!at || char !== char.toLowerCase() ? [at] : []));
  return cuts.flatMap((from, idx) =>
    [...cuts.slice(idx + 1), key.length].flatMap((to) => {
      const refName = lowerlize(key.slice(from, to));
      const suffixes = suffixesOf.get(refName);
      if (!suffixes) return [];
      const name = `${key.slice(0, from)}${mark}${key.slice(to)}`;
      const isGenerated =
        isNamed(name, suffixes) ||
        (name.startsWith("set") && isNamed(lowerlize(name.slice(3)), suffixes)) ||
        /^(set|addOrSub|add|sub|upload).+On§$/.test(name);
      return isGenerated ? [refName] : [];
    }),
  );
};
