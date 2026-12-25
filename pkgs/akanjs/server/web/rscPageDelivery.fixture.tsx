import { type ReactNode, Suspense } from "react";
import { page } from "../../client/route/routeBuilders";
import type { PagesContext } from "../worker/routeTreeBuilder";

const Row = ({ index }: { index: number }) => (
  <li className="flex w-full items-center gap-2 rounded-lg px-3 py-2" data-id={(index * 7919).toString(16)}>
    <div className="truncate text-sm font-medium text-foreground">{`row ${index} of the list`}</div>
    <p className="line-clamp-2 text-xs text-muted-foreground">{`${index * 31} notes, ${index * 17} replies`}</p>
  </li>
);

const Rows = () => (
  <ul>
    {Array.from({ length: 500 }, (_, index) => (
      <Row key={index} index={index} />
    ))}
  </ul>
);

const Late = async ({ run }: { run: () => ReactNode }) => {
  await Bun.sleep(300);
  return run();
};

const waiting = (run: () => ReactNode) => async () => ({
  default: page().render(() => (
    <main>
      <p>shell content</p>
      <Suspense fallback={<i>waiting</i>}>
        <Late run={run} />
      </Suspense>
    </main>
  )),
});

export const pages: PagesContext = {
  "./__root_layout.tsx": async () => ({ default: ({ children }: { children: ReactNode }) => children }),
  "./rows.tsx": async () => ({ default: page().render(() => <Rows />) }),
  "./slow.tsx": waiting(() => <p>{["late", "content"].join(" ")}</p>),
  "./dying.tsx": waiting(() => process.kill(process.pid, "SIGKILL")),
  "./pending.tsx": async () => ({
    default: page().render(() => (
      <main>
        <Rows />
        <Suspense fallback={<i>waiting</i>}>{new Promise<never>(() => undefined)}</Suspense>
      </main>
    )),
  }),
};
