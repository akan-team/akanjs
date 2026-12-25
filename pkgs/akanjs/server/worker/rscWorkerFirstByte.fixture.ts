import { page } from "../../client/route/routeBuilders";
import type { RscWorker } from "../web/rscWorkerHost";
import type { PagesContext } from "./routeTreeBuilder";

const arrivals = new Map<string, PromiseWithResolvers<void>>();
const arrivalOf = (route: string) => {
  const arrival = arrivals.get(route) ?? Promise.withResolvers<void>();
  arrivals.set(route, arrival);
  return arrival;
};

/**
 * In the worker: settles once the test has the first byte of `route`, so what follows is late on any machine. Only
 * below a `.loading()` or a `<Suspense>`: the first byte waits for every level above those.
 */
export const firstByteArrived = async (route: string) => {
  await arrivalOf(route).promise;
  arrivals.delete(route);
};

export const firstBytePages: PagesContext = {
  "./arrived/[route].tsx": async () => ({
    default: page()
      .param("route", String)
      .render(({ route }) => {
        arrivalOf(route).resolve();
        return null;
      }),
  }),
};

export const renderPastFirstByte = async (rsc: RscWorker, route: string) => {
  const result = await rsc.renderWithMeta(new Request(`http://localhost/en/${route}`));
  await rsc.renderWithMeta(new Request(`http://localhost/en/arrived/${route}`));
  return result;
};
