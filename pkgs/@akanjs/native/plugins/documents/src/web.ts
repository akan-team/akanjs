import { defineWebPlugin } from "../../../packages/core/src/index.ts";
import type { DocumentsBridge } from "./common.ts";

export const web = defineWebPlugin<DocumentsBridge>({ methods: {} });
