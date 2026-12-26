import { defineWebPlugin } from "../../../packages/core/src/index.ts";
import type { PrintApi } from "./index.ts";
import { printPage } from "./job.ts";

export const web = defineWebPlugin<PrintApi>({ methods: { open: () => printPage() } });
