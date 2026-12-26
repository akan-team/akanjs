import type { ReactNode } from "react";
import { registerClientReference } from "react-server-dom-webpack/server.node";
import { page } from "../client/route/routeBuilders";
import { askOwnServer } from "./pageCallsProbe.fixture";
import type { PagesContext } from "./worker/routeTreeBuilder";

const Probe = registerClientReference(
  (_: { label: string }): ReactNode => {
    throw new Error("PageCallsProbe is a client component");
  },
  "pagecalls/probe",
  "PageCallsProbe",
);

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
  "./who/[label].tsx": async () => ({
    default: page()
      .param("label", String)
      .prompt("askWho", "Ask who is calling.")
      .guard(async () => {
        await askOwnServer("guard");
      })
      .render(async ({ label }) => (
        <>
          <i>{await askOwnServer(`page-${label}`)}</i>
          <Probe label={label} />
        </>
      )),
  }),
};
