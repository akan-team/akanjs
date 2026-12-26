import path from "node:path";
import { PageCacheControl, serve, ServiceModel } from "akanjs/service";
import { endpoint } from "../signal/endpoint";
import { Public } from "../signal/guards";
import { internal } from "../signal/internal";
import { serverSignal } from "../signal/serverSignal";
import { ServiceSignal } from "../signal/signalRegistry";
import { AkanLib } from "./akanLib";
import { AkanOption } from "./akanOption";
import { AkanServer } from "./akanServer";
import { makeSqliteEnv } from "./resolver/resolver.contract.fixture";

// Loaded by the replicas of `pageDropReplicas.test.ts`, which writes the artifact into this folder first.
const dir = process.env.AKAN_TEST_PAGE_DROP_DIR ?? "";
process.chdir(dir);

class PostService extends serve("pageDropPost" as const, ({ plug }) => ({ pageCache: plug(PageCacheControl) })) {
  async rename(title: string, fails: boolean) {
    return await this.transaction(async () => {
      await Bun.write(path.join(dir, "title"), title);
      await this.pageCache.invalidate({ tags: ["blog"] });
      if (fails) throw new Error("the write is rolled back");
      return true;
    });
  }
}
const postService = ServiceModel.from(PostService);
class PostEndpoint extends endpoint(postService, ({ mutation }) => ({
  renamePost: mutation(Boolean, { guards: [Public] })
    .body("title", String)
    .body("fails", Boolean)
    .exec(async function (title, fails) {
      return await (this as unknown as { pageDropPostService: PostService }).pageDropPostService.rename(title, fails);
    }),
})) {}
class PostInternal extends internal(postService, () => ({})) {}
class PostSignal extends serverSignal(PostEndpoint, PostInternal) {}

export const server = new AkanServer(
  "pageDropTest",
  makeSqliteEnv(dir),
  "all",
  new AkanLib("pageDropTest", {
    databases: [],
    services: [{ service: postService, signal: new ServiceSignal(PostInternal, PostEndpoint, PostSignal) }],
    scalars: [],
    option: new AkanOption(),
  }),
);
