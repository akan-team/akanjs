const iteratorHelpers = "drop every filter find flatMap forEach from map reduce some take toArray".split(" ");
const setMethods = "difference intersection isDisjointFrom isSubsetOf isSupersetOf symmetricDifference union".split(
  " ",
);

const newerThanTheFloor: [owner: object, names: string[]][] = [
  [Iterator, iteratorHelpers],
  [Iterator.prototype, iteratorHelpers],
  [Set.prototype, setMethods],
  [Promise, ["try", "withResolvers"]],
  [Object, ["groupBy"]],
  [Map, ["groupBy"]],
  [Error, ["captureStackTrace", "isError"]],
  [AbortSignal, ["any"]],
  [URL, ["canParse", "parse"]],
  [URLSearchParams.prototype, ["size"]],
  [Uint8Array, ["fromBase64", "fromHex"]],
  [Uint8Array.prototype, ["toBase64", "toHex"]],
];

/** Takes from this runtime what Safari 16.4, Chrome 111 or Firefox 128 lacks; the answer puts it back. */
export const becomeOlderBrowser = () => {
  const taken = newerThanTheFloor.flatMap(([owner, names]) =>
    names.flatMap((name) => {
      const held = Object.getOwnPropertyDescriptor(owner, name);
      if (!held) return [];
      if (!Reflect.deleteProperty(owner, name)) throw new TypeError(`${name} cannot be taken away`);
      return [() => Object.defineProperty(owner, name, held)];
    }),
  );
  return () => {
    for (const putBack of taken) putBack();
  };
};
