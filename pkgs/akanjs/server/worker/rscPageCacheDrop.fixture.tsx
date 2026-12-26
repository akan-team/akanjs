import type { ReactNode } from "react";
import { layout, page } from "../../client/route/routeBuilders";
import type { PagesContext } from "./routeTreeBuilder";

let drawn = 0;
const body = async (name: string) => {
  drawn += 1;
  await Bun.sleep(300);
  return <p>{`${name} ${drawn}`}</p>;
};

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
  "./plain.tsx": async () => ({ default: page().render(() => body("plain")) }),
  "./blog/_layout.tsx": async () => ({
    default: layout()
      .config({ pageCache: { ttl: 3_600_000, tags: ["blog"] } })
      .render(({ children }) => children),
  }),
  "./blog/_index.tsx": async () => ({ default: page().render(() => body("blog")) }),
  "./blog/[slug].tsx": async () => ({
    default: page()
      .param("slug", String)
      .config({ pageCache: { tags: ["post"] } })
      .render(({ slug }) => body(slug)),
  }),
  "./blogger.tsx": async () => ({
    default: page()
      .config({ pageCache: { ttl: 3_600_000 } })
      .render(() => body("blogger")),
  }),
};
