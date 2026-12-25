import path from "node:path";
import { dayjs } from "akanjs/base";
import type { RecentTimeRelative } from "akanjs/ui";
import { plugin } from "bun";
import { transformUseClient } from "./rscUseClientTransform";

const workspaceRoot = path.resolve(import.meta.dir, "../../../..");
//? As in `frameworkObjects.fixture.tsx`: the build narrows this barrel, which whole loads react-dom/client.
const clientRuntime = path.join(workspaceRoot, "pkgs/akanjs/client/clientRuntime.ts");
plugin({
  name: "recent-time-use-client",
  setup(build) {
    build.onLoad({ filter: /[\\/]pkgs[\\/]akanjs[\\/]ui[\\/].*\.tsx?$/ }, async (args) => {
      const source = (await Bun.file(args.path).text()).replaceAll(
        'from "akanjs/client"',
        `from ${JSON.stringify(clientRuntime)}`,
      );
      return { contents: transformUseClient(source, { path: args.path, workspaceRoot }) ?? source, loader: "tsx" };
    });
  },
});

const { renderToReadableStream } = await import("react-server-dom-webpack/server.node");
const { registerClientRuntime } = await import(clientRuntime);
registerClientRuntime({ usePage: () => ({ lang: "ko" }) });
const { RecentTime } = await import(path.join(workspaceRoot, "pkgs/akanjs/ui/RecentTime.tsx"));

const clientManifest = new Proxy({}, { get: (_, key) => ({ id: String(key), chunks: [], name: "RecentTimeText" }) });
const errors: string[] = [];
const stream = await renderToReadableStream(
  <main>
    <RecentTime date={dayjs().subtract(3, "minute")} />
    <RecentTime
      date={dayjs().subtract(3, "minute")}
      relative={({ count, unit, defaultLabel }: RecentTimeRelative) => `${count} ${unit} ${defaultLabel}`}
    />
  </main>,
  clientManifest,
  { onError: (error: unknown) => void errors.push(String(error)) },
);
const flight = await new Response(stream).text();
const wordings = [...flight.matchAll(/"wording":"([^"]*)"/g)].map(([, wording]) => wording);
const drawn = [...flight.matchAll(/"drawnAt":\d+/g)].length;
process.stdout.write(JSON.stringify({ wordings, drawn, errors }));
