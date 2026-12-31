import { goneScriptsSource } from "./shared/goneScripts";
import { leftPageSource } from "./shared/leftPage";

/** @internal Where a split CSR build writes its scripts, under `csr/`; the same path serves them on the web and in a native app. */
export const CSR_CHUNK_DIR = "_akan/csr";
//? Security: the build cannot know a response's nonce, so it writes this in its place on every tag that loads a chunk.
//? A document served without the swap carries a nonce no policy names, and its scripts stay blocked.
/** @internal */
export const CSR_NONCE_PLACEHOLDER = "__AKAN_CSR_NONCE__";
//? The one script a person's document waits for: the reads sent ahead of it are `async`, and so is every tag a page adds.
/** @internal The first script of a split CSR document, which has none of its app's code to say that a deploy took it. */
export const CSR_GONE_SCRIPT: string = `(function(){${leftPageSource}${goneScriptsSource}
  self.addEventListener("error", function(e) {
    var script = e.target;
    if (script.tagName !== "SCRIPT" || script.async || script.src.indexOf("/${CSR_CHUNK_DIR}/") < 0) return;
    if (!self.__AKAN_NATIVE__) whenGone(e);
  }, true);
})();`;
