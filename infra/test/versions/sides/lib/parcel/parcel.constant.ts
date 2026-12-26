import { cnst as shared } from "@libs/shared";
import { enumOf, Int } from "akanjs/base";
import { via } from "akanjs/constant";
import { Stop } from "../__scalar/stop/stop.constant";

export class ParcelStatus extends enumOf("parcelStatus", ["waiting", "sent", "lost"] as const) {}

export class ParcelInput extends via((field) => ({
  title: field(String, { text: "title" }),
  shelf: field(String),
  status: field(ParcelStatus, { default: "waiting" }),
  sendAt: field(Date).optional(),
  tags: field([String]),
  weights: field(Map, { of: Int }),
  stops: field([Stop]),
  photo: field(shared.File).optional(),
})) {}

export class ParcelObject extends via(ParcelInput, (field) => ({
  count: field(Int, { default: 0 }),
})) {}

export class LightParcel extends via(
  ParcelObject,
  ["title", "shelf", "status", "sendAt", "count"] as const,
  (resolve) => ({}),
) {}

export class Parcel extends via(ParcelObject, LightParcel, (resolve) => ({})) {}

export class ParcelInsight extends via(Parcel, (field) => ({
  count: field(Int, { default: 0, accumulate: {} }),
})) {}
