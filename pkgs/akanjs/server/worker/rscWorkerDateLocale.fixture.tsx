import { dayjs } from "akanjs/base";
import { type ReactNode, Suspense } from "react";
import { page } from "../../client/route/routeBuilders";
import type { PagesContext } from "./routeTreeBuilder";

const christmas = "2026-12-25T09:00:00";

const Late = async () => {
  await Bun.sleep(50);
  return <p>{`late ${dayjs(christmas).format("dddd")}`}</p>;
};

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({
    default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  }),
  "./day/_index.tsx": async () => ({
    default: page().render(async () => {
      const early = dayjs(christmas).format("dddd");
      await Bun.sleep(30);
      const parsed = dayjs("25/12/2026", "DD/MM/YYYY").format("dddd");
      return (
        <div>
          <p>{`early ${early} parsed ${parsed} now ${dayjs.locale()}`}</p>
          <Suspense fallback={<i>streaming</i>}>
            <Late />
          </Suspense>
        </div>
      );
    }),
  }),
  "./forced/_index.tsx": async () => ({
    default: page().render(async () => {
      dayjs.locale("ja");
      await Bun.sleep(20);
      return <p>{`forced ${dayjs(christmas).format("dddd")}`}</p>;
    }),
  }),
};
