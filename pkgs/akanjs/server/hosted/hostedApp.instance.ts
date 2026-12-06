import { existsSync } from "node:fs";
import type { BackendEnv } from "akanjs/base";
import { ServerHold } from "akanjs/service";
import { AkanServer } from "../akanServer";
import { createCrossLib } from "../multiInstance.fixture";

const env = JSON.parse(process.env.AKAN_TEST_INSTANCE_ENV ?? "{}") as BackendEnv;
const server = new AkanServer("crossTest", env, "all", createCrossLib());
const holdFile = process.env.HOSTED_INSTANCE_HOLD_FILE;
if (holdFile && existsSync(holdFile)) {
  const release = ServerHold.acquire("test");
  const watch = setInterval(() => {
    if (existsSync(holdFile)) return;
    clearInterval(watch);
    release();
  }, 50);
}
await server.start({ listen: true, web: false });
if (process.env.HOSTED_INSTANCE_PID_FILE) await Bun.write(process.env.HOSTED_INSTANCE_PID_FILE, String(process.pid));
