/** @internal Where a split CSR build writes its scripts, under `csr/`; the same path serves them on the web and in a native app. */
export const CSR_CHUNK_DIR = "_akan/csr";
//? Security: the build cannot know a response's nonce, so it writes this in its place on every tag that loads a chunk.
//? A document served without the swap carries a nonce no policy names, and its scripts stay blocked.
/** @internal */
export const CSR_NONCE_PLACEHOLDER = "__AKAN_CSR_NONCE__";
