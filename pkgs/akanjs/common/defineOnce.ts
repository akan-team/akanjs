/** A property computed at its first read and a plain one from then on. */
export const defineOnce = (target: object, key: PropertyKey, make: () => unknown) => {
  const define = (descriptor: PropertyDescriptor) =>
    Object.defineProperty(target, key, { configurable: true, enumerable: true, ...descriptor });
  define({
    get: () => {
      const value = make();
      define({ value, writable: true });
      return value;
    },
  });
};
