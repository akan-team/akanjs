import { createRequire } from "node:module";
import { isAnswered } from "../../common/answeredFailure";

/** The lazy pieces of the page whose code is on its way, which nothing on the screen tells. */
export const lazyPieces = new Set<PromiseLike<unknown>>();

//? `import` copies its names from the object `require` answers, so this holds for every module that loads after it.
const load = createRequire(import.meta.url);
const react = load("react") as typeof import("react");
const { lazy } = react;

const watchedLazy = ((loadPiece) =>
  lazy(() => {
    const piece = loadPiece();
    const arrive = () => void lazyPieces.delete(piece);
    lazyPieces.add(piece);
    piece.then(arrive, arrive);
    return piece;
  })) as typeof lazy;

type Handler = (...args: unknown[]) => unknown;
const quietHandlers = new WeakMap<Handler, Handler>();

//? A page reports no failure whose user a store action has told (`quietAnswered`). Bun fails a test for each rejection
//? nobody takes and asks no listener first, so what a handler answers takes its own; any other failure stays loud.
const quietOf = (handler: Handler): Handler => {
  const known = quietHandlers.get(handler);
  if (known) return known;
  const quiet = new Proxy(handler, {
    apply: (target, self, args) => {
      const answer: unknown = Reflect.apply(target, self, args);
      if (!(answer instanceof Promise)) return answer;
      const { promise, resolve, reject } = Promise.withResolvers<unknown>();
      answer.then(resolve, (error: unknown) => {
        if (isAnswered(error)) promise.catch(() => undefined);
        reject(error);
      });
      return promise;
    },
  });
  quietHandlers.set(handler, quiet);
  quietHandlers.set(quiet, quiet);
  return quiet;
};

type Draw = (type: unknown, props: Record<string, unknown>, ...rest: unknown[]) => unknown;
const quieting =
  (draw: Draw): Draw =>
  (type, props, ...rest) => {
    const watched = { ...props };
    for (const [name, value] of Object.entries(props))
      if (/^on[A-Z]/.test(name) && typeof value === "function") watched[name] = quietOf(value as Handler);
    return draw(type, watched, ...rest);
  };

Object.assign(react, { lazy: watchedLazy });
//? Which of the two an element is made by is the `jsx` setting of the nearest tsconfig.
for (const name of ["react/jsx-runtime", "react/jsx-dev-runtime"]) {
  const runtime = load(name) as Record<string, unknown>;
  for (const key of ["jsx", "jsxs", "jsxDEV"])
    if (typeof runtime[key] === "function") runtime[key] = quieting(runtime[key] as Draw);
}
