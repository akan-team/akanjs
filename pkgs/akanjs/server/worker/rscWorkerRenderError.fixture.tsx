import { type ReactNode, Suspense } from "react";
import { makePageProto } from "../../client/makePageProto";
import { layout, page } from "../../client/route/routeBuilders";
import { router } from "../../client/router";
import type { PagesContext } from "./routeTreeBuilder";
import { firstByteArrived, firstBytePages } from "./rscWorkerFirstByte.fixture";

const { Err } = makePageProto({});

const PastFirstByte = async ({ route, fail }: { route: string; fail: () => never }): Promise<ReactNode> => {
  await firstByteArrived(route);
  return fail();
};

const Caught = async ({ read }: { read: Promise<string> }): Promise<ReactNode> => {
  try {
    return await read;
  } catch {
    return <b>fallback</b>;
  }
};

const streamed = (route: string, fail: () => never) =>
  page().render(() => (
    <Suspense fallback={<i>loading</i>}>
      <PastFirstByte route={route} fail={fail} />
    </Suspense>
  ));

export const pages: PagesContext = {
  ...firstBytePages,
  "./__root_layout.tsx": async () => ({
    default: ({ children }: { children: ReactNode }) => <main>root:{children}</main>,
  }),
  "./driver/_index.tsx": async () => ({
    default: streamed("driver", () => {
      throw new Error('duplicate key value violates unique constraint "user_email_key" (email=alice@example.com)');
    }),
  }),
  "./denied/_index.tsx": async () => ({
    default: streamed("denied", () => {
      throw new Err("drawing.error.denied");
    }),
  }),
  "./blank/_index.tsx": async () => ({
    default: streamed("blank", () => {
      throw new Error("");
    }),
  }),
  "./caught/_index.tsx": async () => ({
    default: page().render(() => {
      const read = Promise.reject(new Error("backend down"));
      read.catch(() => undefined);
      return <Caught read={read} />;
    }),
  }),
  "./moved/_index.tsx": async () => ({ default: streamed("moved", () => router.redirect("/target")) }),
  "./gone/_index.tsx": async () => ({ default: streamed("gone", () => router.notFound()) }),
  "./failing/_layout.tsx": async () => ({
    default: layout()
      .error(({ digest }) => <p>{`failing error ${digest}`}</p>)
      .render(({ children }) => <section>failing:{children}</section>),
  }),
  "./failing/denied.tsx": async () => ({
    default: page().render(() => {
      throw new Err("drawing.error.denied");
    }),
  }),
};
