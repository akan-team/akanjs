import type { ReactNode } from "react";
import { page } from "../../client/route/routeBuilders";
import { getRequestSplitFontSrcs } from "../../fetch";
import type { PagesContext } from "./routeTreeBuilder";

const shown = () => page().render(() => <p>{`fonts ${Object.values(getRequestSplitFontSrcs()).join()} end`}</p>);

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({
    default: ({ children }: { children: ReactNode }) => <main>{children}</main>,
  }),
  "./booted/_index.tsx": async () => ({ default: shown() }),
  "./updated/_index.tsx": async () => ({ default: shown() }),
};
