import { RequestLoad } from "./RequestLoad";
import { RoomLoad } from "./RoomLoad";
import type { LoadPlan } from "./speedCases";

//? A process of its own, so that neither its CPU time nor its pauses are the measured server's.
const plan = JSON.parse(process.argv[2] ?? "") as LoadPlan;
const seen = plan.kind === "room" ? await RoomLoad.run(plan) : await RequestLoad.run(plan);
console.info(JSON.stringify(seen));
process.exit(0);
