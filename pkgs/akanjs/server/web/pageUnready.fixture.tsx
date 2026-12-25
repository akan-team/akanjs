import type { ReactNode } from "react";
import { layout, page } from "../../client/route/routeBuilders";
import { HttpClient } from "../../fetch/client/httpClient";
import type { PagesContext } from "../worker/routeTreeBuilder";

const read = async (name: string) => {
  const { text } = await new HttpClient(process.env.AKAN_TEST_UNREADY_API ?? "").get<{ text: string }>(`/${name}`);
  return <p>{text}</p>;
};

const reading = (name: string) => async () => ({ default: page().render(async () => await read(name)) });

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({
    default: ({ children }: { children: ReactNode }) => <main>root:{children}</main>,
  }),
  "./unreachable/_index.tsx": reading("databaseUnreachable"),
  "./unanswered/_index.tsx": reading("databaseUnanswered"),
  "./broken/_index.tsx": reading("broken"),
  "./own/_layout.tsx": async () => ({
    default: layout()
      .error(() => <p>own error view</p>)
      .render(({ children }) => <section>{children}</section>),
  }),
  "./own/_index.tsx": reading("databaseUnreachable"),
  "./streamed/_index.tsx": async () => ({
    default: page()
      .loading(() => <i>page loading</i>)
      .render(async () => {
        await Bun.sleep(200);
        return await read("databaseUnreachable");
      }),
  }),
  "./caught/_index.tsx": async () => ({
    default: page().render(async () => await read("databaseUnreachable").catch(() => <p>without the list</p>)),
  }),
};
