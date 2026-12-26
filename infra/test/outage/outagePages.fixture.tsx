import { getEnv } from "akanjs/base";
import type { ReactNode } from "react";
import { page } from "../../../pkgs/akanjs/client/route/routeBuilders";
import { HttpClient } from "../../../pkgs/akanjs/fetch/client/httpClient";
import type { PagesContext } from "../../../pkgs/akanjs/server/worker/routeTreeBuilder";

const titlesOf = async (shelf: string) => {
  const api = new HttpClient(getEnv().serverHttpUri);
  const notes = await api.get<{ title: string }[]>(`/outageNote/outageNoteListOnShelf/${shelf}`);
  return notes.map(({ title }) => title);
};

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
  "./plain.tsx": async () => ({ default: page().render(() => <p>nothing read</p>) }),
  "./shelf/[shelf].tsx": async () => ({
    default: page()
      .param("shelf", String)
      .render(async ({ shelf }) => <p>{`titles:${(await titlesOf(shelf)).join(",")};`}</p>),
  }),
};
