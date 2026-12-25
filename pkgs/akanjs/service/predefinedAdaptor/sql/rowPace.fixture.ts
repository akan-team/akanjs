import { spyOn } from "bun:test";
import { RowPace } from "./RowPace";

/** Lets every piece of work take as many rows as it may, however busy the machine is; returns what ends that. */
export const evenPace = () => {
  const spies = [
    spyOn(RowPace, "first").mockImplementation((most) => most),
    spyOn(RowPace.prototype, "took").mockImplementation(() => undefined),
  ];
  return () => {
    for (const spy of spies) spy.mockRestore();
  };
};
