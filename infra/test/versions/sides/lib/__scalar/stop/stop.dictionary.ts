import { scalarDictionary } from "akanjs/dictionary";

import type { Stop } from "./stop.constant";

export const dictionary = scalarDictionary(["en", "ko"])
  .of((t) => t(["Stop", "Stop"]).desc(["Stop", "Stop"]))
  .model<Stop>((t) => ({
    place: t(["Place", "Place"]).desc(["Place", "Place"]),
    at: t(["At", "At"]).desc(["At", "At"]),
    weights: t(["Weights", "Weights"]).desc(["Weights", "Weights"]),
    note: t(["Note", "Note"]).desc(["Note", "Note"]),
  }));
