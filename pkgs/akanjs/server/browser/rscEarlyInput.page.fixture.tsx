import { hydrateRoot } from "react-dom/client";
import { RscEarlyInput } from "./rscEarlyInput";
import { EarlyInputDocument } from "./rscEarlyInput.document.fixture";
import { EarlyWalkDocument } from "./rscEarlyInput.walk.document.fixture";

const isWalk = location.pathname === "/walk";
if (!isWalk) globalThis.earlyInputChunk = fetch("/late-chunk", { cache: "no-store" });
else if (!new URLSearchParams(location.search).has("alive"))
  globalThis.earlyWalkChunks = { b: Promise.withResolvers<void>(), c: Promise.withResolvers<void>() };
for (const tag of document.head.querySelectorAll("script[data-akan-boot]")) tag.remove();
RscEarlyInput.hydrating(() => hydrateRoot(document, isWalk ? <EarlyWalkDocument /> : <EarlyInputDocument />));
document.documentElement.dataset.live = "1";
