import path from "node:path";
import type { ReactNode } from "react";
import { registerClientReference } from "react-server-dom-webpack/server.node";
import { page } from "../client/route/routeBuilders";
import { untrackedHeaders } from "../fetch/requestStorage";
import { askOwnServer } from "./callerHopsProbe.fixture";
import type { PagesContext } from "./worker/routeTreeBuilder";

const Probe = registerClientReference(
  (_: { label: string }): ReactNode => {
    throw new Error("CallerHopsProbe is a client component");
  },
  "callerhops/probe",
  "CallerHopsProbe",
);

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
  "./who/[label].tsx": async () => ({
    default: page()
      .param("label", String)
      .prompt("askWho", "Ask who is calling.")
      .guard(async () => {
        await Bun.write(
          path.join(process.env.AKAN_TEST_CALLER_HOPS_DIR ?? "", "asked-guard"),
          await askOwnServer(untrackedHeaders()),
        );
      })
      .render(async ({ label }) => {
        const answer = await askOwnServer(untrackedHeaders());
        //? A prompt's answer holds what `fetch` clients read, which this plain call is not.
        await Bun.write(path.join(process.env.AKAN_TEST_CALLER_HOPS_DIR ?? "", `asked-${label}`), answer);
        return (
          <>
            <i>{`page:${answer};`}</i>
            <Probe label={label} />
          </>
        );
      }),
  }),
};
