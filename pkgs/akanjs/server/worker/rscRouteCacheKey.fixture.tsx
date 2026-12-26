import type { ReactNode } from "react";
import { layout, page } from "../../client/route/routeBuilders";
import { headers } from "../../fetch";
import { RouteCacheTally } from "../shared/routeCacheTally";
import { generatedRootLayoutOf } from "./generatedRootLayout.fixture";
import type { PagesContext } from "./routeTreeBuilder";

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
  "./plain.tsx": async () => ({ default: page().render(() => <p>plain body</p>) }),
  "./language.tsx": async () => ({
    default: page().render(() => <p>{`language=${headers().get("accept-language") ?? "-"}`}</p>),
  }),
  "./list.tsx": async () => ({
    default: page()
      .search("sort", String)
      .render(({ sort }) => <p>{`sort=${sort ?? "-"}`}</p>),
  }),
  "./exact.tsx": async () => ({
    default: page()
      .config({ canonicalQuery: false })
      .render(() => <p>exact body</p>),
  }),
  "./terms.tsx": async () => ({
    default: page()
      .config({ ssr: "static" })
      .render(() => <p>terms body</p>),
  }),
  "./archive/_layout.tsx": async () => ({
    default: layout()
      .config({ canonicalQuery: false })
      .render(({ children }) => children),
  }),
  "./archive/item.tsx": async () => ({ default: page().render(() => <p>archive body</p>) }),
  "./campaign.tsx": async () => ({
    default: page()
      .search("utm_source", String)
      .render(({ utm_source }) => <p>{`source=${utm_source ?? "-"}`}</p>),
  }),
  "./(promo)/__root_layout.tsx": generatedRootLayoutOf(
    layout()
      .search("utm_source", String)
      .render(({ children, utm_source }) => <div data-source={utm_source ?? "-"}>{children}</div>),
  ),
  "./(promo)/sale.tsx": async () => ({ default: page().render(() => <p>sale body</p>) }),
  "./tally.tsx": async () => ({
    default: page().render(() => {
      const { hit, miss } = RouteCacheTally.snapshot().rsc;
      return (
        <p>{`tally=${hit["requested-query"]},${miss["requested-query"]},${hit["rewritten-query"]},${miss["rewritten-query"]}`}</p>
      );
    }),
  }),
};
