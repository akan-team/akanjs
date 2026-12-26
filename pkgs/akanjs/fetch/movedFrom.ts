import { headers } from "./requestStorage";

/**
 * The route pattern (`/:lang/room/:roomId`) whose layouts the browser still shows as it asks for this page, on a move
 * within the app; `null` for a page read anew: a document, `router.refresh()`, a page shown from memory and read again
 * behind it, or a move asked for a second time, whole. A layout may leave out what only a first draw needs, if the
 * browser can ask for it by itself: the answer is kept, and Back or a prefetched link may show it once those layouts are
 * gone. The browser says it, so it decides nothing about access.
 */
export const movedFrom = (): string | null => headers().get("x-akan-rsc-current-route") ?? null;
