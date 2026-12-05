import type { BackendEnv } from "akanjs/base";
import { AkanServer } from "../akanServer";
import { createCrossLib } from "../multiInstance.fixture";
import type { HostedAppSpec } from "./hostedApp";

const env = JSON.parse(process.env.AKAN_TEST_INSTANCE_ENV ?? "{}") as BackendEnv;
const apps = JSON.parse(process.env.HOSTED_HOST_APPS ?? "{}") as Record<string, HostedAppSpec>;
const lib = createCrossLib();
lib.option.hostApps({
  path: "/apps",
  apps,
  admit: (req) => {
    if (req.headers.has("x-refuse")) return new Response("refused", { status: 403 });
    const role = new URL(req.url).searchParams.get("as");
    return role ? { context: { role } } : undefined;
  },
});
const server = new AkanServer("crossTest", env, "all", lib);
await server.start({ listen: true, web: false });
process.stdout.write("ready\n");
