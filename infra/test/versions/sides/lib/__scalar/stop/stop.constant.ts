import { Int } from "akanjs/base";
import { via } from "akanjs/constant";

export class Stop extends via((field) => ({
  place: field(String),
  at: field(Date),
  weights: field(Map, { of: Int }),
  note: field(String).optional(),
})) {}
