import type { ReactNode } from "react";
import { registerClientReference } from "react-server-dom-webpack/server.node";
import { layout, page } from "../../client/route/routeBuilders";
import { generatedRootLayoutOf } from "../worker/generatedRootLayout.fixture";
import type { PagesContext } from "../worker/routeTreeBuilder";

const clientReference = <Props,>(name: string) =>
  registerClientReference(
    (_: Props): ReactNode => {
      throw new Error(`${name} is a client component`);
    },
    "kept-page/client",
    name,
  );
const Mounted = clientReference<{ name: string; shows?: string; draw?: number; children?: ReactNode }>("Mounted");
const LevelBoundary = clientReference<{ children?: ReactNode }>("RouteLevelBoundary");

const Late = async ({ name, shows }: { name: string; shows: string }) => {
  await Bun.sleep(5);
  return <Mounted name={name} shows={shows} />;
};

let workDraws = 0;

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({
    default: ({ children }: { children: ReactNode }) => (
      <Mounted name="root">
        <LevelBoundary>{children}</LevelBoundary>
      </Mounted>
    ),
    LevelBoundary,
  }),
  "./(work)/__root_layout.tsx": generatedRootLayoutOf(
    layout()
      .search("window", String)
      .render(({ children, window }) => (
        <Mounted name="work" shows={window ?? "shut"} draw={++workDraws}>
          {children}
        </Mounted>
      )),
  ),
  "./(work)/room/[roomId].tsx": async () => ({
    default: page()
      .param("roomId", String)
      .search("file", String)
      .config({ rscPatchHeadSafe: true })
      .head(({ roomId }) => <title>{roomId}</title>)
      .loading(() => <i>loading</i>)
      .render(async ({ roomId, file }) => {
        await Bun.sleep(5);
        return (
          <Mounted name="room" shows={`${roomId} ${file ?? "-"}`}>
            <Late name="lines" shows={`lines of ${roomId} ${file ?? "-"}`} />
          </Mounted>
        );
      }),
  }),
  "./(work)/hall.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true, gesture: true, transition: "stack" })
      .head(() => <title>hall</title>)
      .render(() => <Late name="lines" shows="lines of the hall" />),
  }),
};
