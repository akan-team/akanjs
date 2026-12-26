import { adapt } from "../adapt";
import { DatabaseAdaptorRole, WebsocketAdaptorRole } from "./role.adaptor";
import type { PageCacheDrop } from "./websocket.adaptor";

/** Drops pages from the page cache of every server before their time runs out, in every language and for every host. */
export class PageCacheControl extends adapt("pageCacheControl", ({ plug }) => ({
  database: plug(DatabaseAdaptorRole),
  websocket: plug(WebsocketAdaptorRole),
})) {
  /**
   * Answers whether the drop went out to every server at once. One that did not goes out when Redis is back, and until
   * then the other servers keep their pages. Inside a transaction it waits for the commit and answers `true`.
   */
  async invalidate({ tags = [], paths = [] }: PageCacheDrop): Promise<boolean> {
    if (!tags.length && !paths.length) return true;
    let isOut = true;
    //? Dropped sooner, a page drawn before the commit would show the old record and stay for its whole time.
    await this.database.afterCommit(async () => {
      isOut = await this.#send({ tags, paths });
    });
    return isOut;
  }

  async #send(drop: PageCacheDrop): Promise<boolean> {
    try {
      if (await this.websocket.publishPageDrop?.(drop)) return true;
      this.logger.debug(`Not every server heard at once that pages are dropped: ${JSON.stringify(drop)}`);
    } catch (error) {
      this.logger.error(`Pages could not be dropped (${JSON.stringify(drop)}): ${String(error)}`);
    }
    return false;
  }
}
