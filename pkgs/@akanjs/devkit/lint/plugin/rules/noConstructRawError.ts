import { defineRule } from "../ruleKit";
import { rawErrorVisitor } from "./noThrowRawError";

export const noConstructRawError = defineRule(
  "warn",
  {
    built:
      "Do not construct a raw `Error`: rejected, returned or stored, it carries no translatable key or status. Use the typed `Err` (import { Err } from the app/lib dict), e.g. new Err('<module>.error.<key>'), and register the key in that module's dictionary `.error({})`.",
  },
  rawErrorVisitor("built"),
);
