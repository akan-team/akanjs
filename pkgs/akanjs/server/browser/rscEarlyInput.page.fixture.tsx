import { hydrateRoot } from "react-dom/client";
import { RscEarlyInput } from "./rscEarlyInput";
import { EarlyInputDocument } from "./rscEarlyInput.document.fixture";

globalThis.earlyInputChunk = fetch("/late-chunk", { cache: "no-store" });
for (const tag of document.head.querySelectorAll("script[data-akan-boot]")) tag.remove();
RscEarlyInput.hydrating(() => hydrateRoot(document, <EarlyInputDocument />));
document.documentElement.dataset.live = "1";
