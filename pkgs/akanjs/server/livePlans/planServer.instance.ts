import type { BackendEnv } from "akanjs/base";
import { AkanServer } from "../akanServer";
import { createPlanLib } from "./planApp.fixture";

// Spawned by `PlanServer.fixture.ts`, which also sets `PORT`.
const env = JSON.parse(process.env.AKAN_TEST_INSTANCE_ENV ?? "{}") as BackendEnv;
const server = new AkanServer("livePlans", env, "all", createPlanLib());
await server.start({ listen: true, web: false });
process.stdout.write("ready\n");
