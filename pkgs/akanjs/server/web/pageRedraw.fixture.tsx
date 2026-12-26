import fs from "node:fs";
import type { ReactNode } from "react";
import { layout, page } from "../../client/route/routeBuilders";
import type { PagesContext } from "../worker/routeTreeBuilder";

const fileOf = (name: string) => `${process.env.AKAN_TEST_REDRAW_DIR}/${name}`;

/** Notes that `name` was drawn, and ends the worker the first `times`. */
const endWorker = (name: string, times: number) => {
  const file = fileOf(name);
  fs.appendFileSync(file, ".");
  if (fs.statSync(file).size <= times) process.kill(process.pid, "SIGKILL");
};

const late = async (name: string, times: number, children: ReactNode) => {
  await Bun.sleep(60);
  endWorker(name, times);
  return <section>{children}</section>;
};

/** Says that `name` is being drawn, and ends the worker the first time once the test asks for it. */
const whenTold = async (name: string) => {
  fs.writeFileSync(fileOf(`${name}.drawing`), "");
  while (!fs.existsSync(fileOf(`${name}.end`))) await Bun.sleep(5);
  endWorker(name, 1);
  return <section>whole page</section>;
};

const whole = { default: page().render(() => <p>whole page</p>) };

const unsent = (name: string) => async () => {
  endWorker(name, 1);
  return whole;
};

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({
    default: ({ children }: { children: ReactNode }) => <main>root:{children}</main>,
  }),
  "./unsent/_index.tsx": unsent("unsent"),
  "./unsent-move/_index.tsx": unsent("unsent-move"),
  "./unsent-post/_index.tsx": unsent("unsent-post"),
  "./plain/_index.tsx": async () => whole,
  "./shell/_layout.tsx": async () => ({
    default: layout().render(({ children }) => late("shell", 1, children)),
  }),
  "./shell/_index.tsx": async () => whole,
  "./always/_layout.tsx": async () => ({
    default: layout().render(({ children }) => late("always", 99, children)),
  }),
  "./always/_index.tsx": async () => whole,
  "./streamed/_index.tsx": async () => ({
    default: page()
      .loading(() => <i>page loading</i>)
      .render(async () => await whenTold("streamed")),
  }),
  "./left/_layout.tsx": async () => ({
    default: layout().render(async () => await whenTold("left")),
  }),
  "./left/_index.tsx": async () => whole,
};
