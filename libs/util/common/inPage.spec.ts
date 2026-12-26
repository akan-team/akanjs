//? akanjs asks again until the server answers only where there is a `window`: a server's render would wait on it.
export const inPage = async (run: () => Promise<unknown>) => {
  Object.defineProperty(globalThis, "window", { value: new EventTarget(), configurable: true });
  try {
    await run();
  } finally {
    Reflect.deleteProperty(globalThis, "window");
  }
};
