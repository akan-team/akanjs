import type { ReactNode } from "react";
import { registerClientReference } from "react-server-dom-webpack/server.node";
import { layout, page } from "../../client/route/routeBuilders";
import { router } from "../../client/router";
import { FetchHandle } from "../../fetch/client/fetchHandle";
import type { PagesContext } from "../worker/routeTreeBuilder";
import { untilSent } from "./ssrSentPart.fixture";

const ReadsWindow = registerClientReference(
  (_: { label: string }): ReactNode => {
    throw new Error("ReadsWindow is a client component");
  },
  "routecontent/readsWindow",
  "ReadsWindow",
);

const StreamedLabel = registerClientReference(
  (_: { of: Promise<string> }): ReactNode => {
    throw new Error("StreamedLabel is a client component");
  },
  "routecontent/streamedLabel",
  "StreamedLabel",
);

const LevelBoundary = registerClientReference(
  (_: { children?: ReactNode }): ReactNode => {
    throw new Error("LevelBoundary is a client component");
  },
  "routecontent/levelBoundary",
  "RouteLevelBoundary",
);

const AwaitsLabel = async ({ of }: { of: Promise<string> }) => <b>{await of}</b>;

const refusedRead = () => {
  const request = Promise.reject(new Error("read refused"));
  return FetchHandle.of<{ label: string }, { label: Promise<string> }>(
    [request],
    async () => ({ label: await request }),
    { label: () => request },
  );
};

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({
    default: ({ children }: { children: ReactNode }) => <main>root:{children}</main>,
    LevelBoundary,
  }),
  "./quick/_index.tsx": async () => ({
    default: page().render(async () => {
      await Bun.sleep(30);
      return <p id="quick">quick content</p>;
    }),
  }),
  "./large/_index.tsx": async () => ({
    default: page().render(async () => {
      await Bun.sleep(30);
      return <article id="large">{"x".repeat(30_000)}</article>;
    }),
  }),
  "./loading/_index.tsx": async () => ({
    default: page()
      .loading(() => <i>page loading</i>)
      .render(async () => {
        await untilSent("<i>page loading</i>");
        return <p>loaded content</p>;
      }),
  }),
  "./section/_layout.tsx": async () => ({
    default: layout()
      .loading(() => <i>section loading</i>)
      .render(async ({ children }) => {
        await untilSent("<i>section loading</i>");
        return <section>section:{children}</section>;
      }),
  }),
  "./section/inner.tsx": async () => ({
    default: page().render(async () => <p>inner content</p>),
  }),
  "./gone/_index.tsx": async () => ({
    default: page().render(async () => {
      await Bun.sleep(20);
      return router.notFound();
    }),
  }),
  "./moved/_index.tsx": async () => ({
    default: page().render(async () => {
      await Bun.sleep(20);
      return router.redirect("/quick");
    }),
  }),
  "./broken/_index.tsx": async () => ({
    default: page().render(async () => {
      await Bun.sleep(20);
      throw new Error("page broke");
    }),
  }),
  "./clientonly/_index.tsx": async () => ({
    default: page().render(async () => {
      await Bun.sleep(20);
      return <ReadsWindow label="client only" />;
    }),
  }),
  "./failing/_layout.tsx": async () => ({
    default: layout()
      .error(({ digest }) => <p id="failing-error">failing error {digest}</p>)
      .render(({ children }) => <section>failing:{children}</section>),
  }),
  "./failing/inner.tsx": async () => ({
    default: page().render(async () => {
      await Bun.sleep(20);
      throw new Error("inner broke");
    }),
  }),
  "./failing/streamed.tsx": async () => ({
    default: page().render(() => {
      const { label } = refusedRead();
      return (
        <p id="beside">
          beside <StreamedLabel of={label} />
        </p>
      );
    }),
  }),
  "./failing/awaited.tsx": async () => ({
    default: page().render(async () => {
      const { label } = refusedRead();
      return <p>{await label}</p>;
    }),
  }),
  "./failing/nested.tsx": async () => ({
    default: page().render(() => {
      const { label } = refusedRead();
      return (
        <p id="nested">
          nested <AwaitsLabel of={label} />
        </p>
      );
    }),
  }),
  "./late/_layout.tsx": async () => ({
    default: layout()
      .loading(() => <i>late loading</i>)
      .render(async ({ children }) => {
        await untilSent("<i>late loading</i>");
        return (
          <section>
            late:{children}
            <aside id="beside">beside</aside>
          </section>
        );
      }),
  }),
  "./late/broken.tsx": async () => ({
    default: page().render(async () => {
      await untilSent('<aside id="beside">');
      throw new Error("late page broke");
    }),
  }),
  "./failing/lost/_layout.tsx": async () => ({
    default: layout()
      .notFound(async () => <p>{await refusedRead().label}</p>)
      .render(({ children }) => <div>lost:{children}</div>),
  }),
  "./failing/lost/_index.tsx": async () => ({ default: page().render(() => router.notFound()) }),
};
