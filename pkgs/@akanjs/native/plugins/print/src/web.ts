import { defineWebPlugin } from "../../../packages/core/src/index.ts";
import type { PrintBridge } from "./common.ts";
import { printPage } from "./job.ts";

export const web = defineWebPlugin<PrintBridge>({ methods: { open: () => printPage() } });
