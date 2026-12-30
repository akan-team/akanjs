import { ConstantRegistry } from "akanjs/constant";
import { unfitFieldsOf } from "../constant/purify";
import { UnchosenDates } from "./UnchosenDates";

/** What an agent is told where a person finds the submit button disabled. */
export const heldBackOf = (refName: string, form: object): string => {
  const dates = UnchosenDates.missingIn(refName, form);
  const unfit = unfitFieldsOf(ConstantRegistry.getDatabase(refName).input, form).filter(
    (path) => !dates.includes(path),
  );
  return [
    `The ${refName} form is not ready to submit.`,
    ...(dates.length ? [`No date is chosen yet for ${dates.join(", ")}.`] : []),
    ...(unfit.length ? [`Empty, or holding what the model refuses: ${unfit.join(", ")}.`] : []),
  ].join(" ");
};
