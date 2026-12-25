import path from "node:path";
import type { ReactNode } from "react";
import { page } from "../client/route/routeBuilders";
import type { PagesContext } from "./worker/routeTreeBuilder";

const titleOf = async () => await Bun.file(path.join(process.env.AKAN_TEST_PAGE_DROP_DIR ?? "", "title")).text();

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
  "./blog.tsx": async () => ({
    default: page()
      .config({ pageCache: { ttl: 3_600_000, tags: ["blog"] } })
      .render(async () => <p>{`title:${await titleOf()};`}</p>),
  }),
};
