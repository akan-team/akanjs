import { appendFileSync } from "node:fs";
import type { ReactNode } from "react";
import { layout, page } from "../../client/route/routeBuilders";
import { AkanRedirectError } from "../../client/router";
import { generatedRootLayoutOf } from "./generatedRootLayout.fixture";
import type { PagesContext } from "./routeTreeBuilder";

const log = (name: string) => {
  if (process.env.AKAN_TEST_HEAD_LOG) appendFileSync(process.env.AKAN_TEST_HEAD_LOG, `${name}\n`);
};
const headOf = (name: string) => () => {
  log(name);
  return <title>{name}</title>;
};
const Titled = () => <title>from a component</title>;

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
  "./cached.tsx": async () => ({
    default: page()
      .head(headOf("cached"))
      .render(() => <p>cached body</p>),
  }),
  "./safe.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true })
      .head(headOf("safe"))
      .render(() => <p>safe body</p>),
  }),
  "./faded.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true, transition: "fade" })
      .head(headOf("faded"))
      .render(() => <p>faded body</p>),
  }),
  "./patient.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true, previousPageStays: "untilDrawn" })
      .head(headOf("patient"))
      .render(() => <p>patient body</p>),
  }),
  "./sliding.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true, gesture: true, transition: { base: "stack", lg: "none" } })
      .head(headOf("sliding"))
      .render(() => <p>sliding body</p>),
  }),
  "./rising.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true, gesture: true, transition: { base: "bottomUp", lg: "stack" } })
      .head(headOf("rising"))
      .render(() => <p>rising body</p>),
  }),
  "./wordy.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true })
      .head(() => {
        log("wordy");
        return (
          <>
            <title>wordy</title>
            <meta name="description" content={"설명".repeat(400)} />
          </>
        );
      })
      .render(() => <p>wordy body</p>),
  }),
  "./query/_layout.tsx": async () => ({
    default: layout()
      .search("tab", String)
      .head(({ tab }) => <meta name="section" content={tab ?? "none"} />)
      .render(({ children }) => children),
  }),
  "./query/list.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true })
      .head(headOf("list"))
      .render(() => <p>list body</p>),
  }),
  "./query/board.tsx": async () => ({
    default: page()
      .search("page", String)
      .config({ rscPatchHeadSafe: true })
      .head(headOf("board"))
      .render(() => <p>board body</p>),
  }),
  "./chat/_layout.tsx": async () => ({
    default: layout().render(({ children }) => {
      log("chat layout");
      return <div data-pane="chat">{children}</div>;
    }),
  }),
  "./chat/[channelId].tsx": async () => ({
    default: page()
      .param("channelId", String)
      .config({ rscPatchHeadSafe: true })
      .head(headOf("channel"))
      .render(({ channelId }) => <p>{`channel ${channelId} body`}</p>),
  }),
  "./org/[orgId]/_layout.tsx": async () => ({
    default: layout()
      .param("orgId", String)
      .render(({ children, orgId }) => <div data-org={orgId}>{children}</div>),
  }),
  "./org/[orgId]/[docId].tsx": async () => ({
    default: page()
      .param("orgId", String)
      .param("docId", String)
      .config({ rscPatchHeadSafe: true })
      .head(headOf("doc"))
      .render(({ docId }) => <p>{`doc ${docId} body`}</p>),
  }),
  "./(window)/__root_layout.tsx": generatedRootLayoutOf(
    layout()
      .search("window", String)
      .render(({ children, window }) => <div data-window={window ?? "shut"}>{children}</div>),
  ),
  "./(window)/desk.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true })
      .head(headOf("desk"))
      .render(() => <p>desk body</p>),
  }),
  "./quiet/_layout.tsx": async () => ({
    default: layout()
      .head(() => <>{false}</>)
      .render(({ children }) => children),
  }),
  "./quiet/bare.tsx": async () => ({
    default: page().render(() => <p>bare body</p>),
  }),
  "./(guest)/_layout.tsx": async () => ({
    default: layout().render(({ children }) => <div data-group="guest">{children}</div>),
  }),
  "./(guest)/account/login.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true })
      .head(headOf("login"))
      .render(() => <p>login body</p>),
  }),
  "./(guest)/account/signup.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true })
      .head(headOf("signup"))
      .render(() => <p>signup body</p>),
  }),
  "./(member)/_layout.tsx": async () => ({
    default: layout().render(({ children }) => <div data-group="member">{children}</div>),
  }),
  "./(member)/account/settings.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true })
      .head(headOf("settings"))
      .render(() => <p>settings body</p>),
  }),
  "./vault/_layout.tsx": async () => ({
    default: layout()
      .guard(() => {
        log("vault guard");
        throw new AkanRedirectError("/en/signin");
      })
      .render(({ children }) => children),
  }),
  "./open/_layout.tsx": async () => ({
    default: layout()
      .guard(() => log("open guard"))
      .render(({ children }) => children),
  }),
  "./open/plain.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true })
      .head(() => {
        log("plain");
        return (
          <>
            <title>plain</title>
            <script type="application/ld+json">{"{}"}</script>
          </>
        );
      })
      .render(() => <p>plain body</p>),
  }),
  "./open/composed.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true })
      .head(() => <Titled />)
      .render(() => <p>composed body</p>),
  }),
  "./open/headless.tsx": async () => ({
    default: page().render(() => <p>headless body</p>),
  }),
  "./vault/sealed.tsx": async () => ({
    default: page()
      .config({ rscPatchHeadSafe: true })
      .head(headOf("sealed"))
      .render(() => <p>sealed body</p>),
  }),
};
