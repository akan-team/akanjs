import { base64ToBytes } from "../../../packages/core/src/args.ts";
import { defineWebPlugin } from "../../../packages/core/src/index.ts";
import type { DocumentsBridge } from "./common.ts";
import { hasFileHandles, webDocuments } from "./webDocuments.ts";

export const web = defineWebPlugin<DocumentsBridge>({
  methods: hasFileHandles()
    ? {
        open: ({ id }) => webDocuments.open(id),
        save: ({ id, version, data }) => webDocuments.save(id, version, base64ToBytes(data)),
        recent: async () => ({ documents: await webDocuments.recent() }),
      }
    : {},
});
