import { type ReactNode, Suspense } from "react";
import { page } from "../../client/route/routeBuilders";
import { router } from "../../client/router";
import type { PagesContext } from "./routeTreeBuilder";

type Settled = Awaited<ReactNode>;

const later = async (ms: number, settle: () => Settled): Promise<Settled> => {
  await Bun.sleep(ms);
  return settle();
};

const beside = (settle: () => Settled) =>
  page().render(async () => {
    const started = later(40, settle);
    await later(10, () => {
      throw new Error("first read failed");
    });
    return <Suspense>{started}</Suspense>;
  });

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({
    default: ({ children }: { children: ReactNode }) => <main>root:{children}</main>,
  }),
  "./loose.tsx": async () => ({
    default: beside(() => {
      throw new Error("second read failed");
    }),
  }),
  "./looseMove.tsx": async () => ({ default: beside(() => router.redirect("/target")) }),
  "./steady.tsx": async () => ({
    default: page().render(() => (
      <Suspense fallback={<i>loading</i>}>
        {later(300, () => (
          <b>steady content</b>
        ))}
      </Suspense>
    )),
  }),
};
