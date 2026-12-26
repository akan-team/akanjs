import { cnst as shared } from "@libs/shared";
import { Binary, ID, Int } from "akanjs/base";
import { endpoint, internal, Public, slice } from "akanjs/signal";

import * as cnst from "../cnst";
import * as srv from "../srv";

export class ParcelInternal extends internal(srv.parcel, ({ process, interval, cron }) => ({
  carryParcel: process(Boolean)
    .msg("name", String)
    .msg("stop", cnst.Stop)
    .msg("stops", [cnst.Stop])
    .msg("at", Date)
    .msg("status", cnst.ParcelStatus)
    .msg("count", Int)
    .msg("bytes", Binary)
    .msg("note", String, { nullable: true })
    .exec(async function (name, stop, stops, at, status, count, bytes, note) {
      return this.parcelService.carried(name, [stop, stops, at, status, count, bytes, note]);
    }),
  carryPhoto: process(Boolean)
    .msg("name", String)
    .msg("photo", shared.File)
    .exec(async function (name, photo) {
      return this.parcelService.carried(name, [photo]);
    }),
  everySecond: interval(1_000).exec(async function () {
    this.parcelService.tick("interval");
  }),
  everyMinute: cron("* * * * *").exec(async function () {
    this.parcelService.tick("cron");
  }),
})) {}

export class ParcelSlice extends slice(
  srv.parcel,
  { guards: { root: Public, get: Public, cru: Public }, mcp: false },
  (init) => ({
    onShelf: init({ guards: [Public], mcp: false })
      .param("shelf", String)
      .live()
      .exec(function (shelf) {
        return this.parcelService.queryOnShelf(shelf);
      }),
    named: init({ guards: [Public], mcp: false })
      .search("text", String)
      .exec(function (text) {
        return this.parcelService.queryNamed(text ?? "");
      }),
  }),
) {}

export class ParcelEndpoint extends endpoint(srv.parcel, ({ query, mutation, pubsub }) => ({
  whichSide: query(String, { guards: [Public], mcp: false }).exec(() => process.env.SIDE ?? ""),
  cachedStop: query(cnst.Stop, { guards: [Public], cache: 600_000, mcp: false })
    .param("name", String)
    .exec((name) => {
      const place = `${name} by ${process.env.SIDE} ${crypto.randomUUID()}`;
      return { place, at: new Date(), weights: new Map([["kg", 3]]) } as never;
    }),
  limitedParcel: query(String, { guards: [Public], rateLimit: { calls: 10, windowMs: 600_000 }, mcp: false }).exec(
    () => "in",
  ),
  addParcelOnce: mutation(cnst.Parcel, { guards: [Public], mcp: false })
    .body("title", String)
    .exec(async function (title) {
      return await this.parcelService.add(title, "once");
    }),
  bumpParcel: mutation(cnst.Parcel, { guards: [Public], mcp: false })
    .param("parcelId", ID)
    .exec(async function (parcelId) {
      return await this.parcelService.bump(parcelId);
    }),
  carry: mutation(String, { guards: [Public], mcp: false })
    .body("name", String)
    .body("stop", cnst.Stop)
    .body("at", Date)
    .body("delay", Int, { nullable: true })
    .exec(async function (name, stop, at, delay): Promise<string> {
      return await this.parcelService.carry(name, stop, at.toDate(), delay ? { delay } : {});
    }),
  carryPhoto: mutation(String, { guards: [Public], mcp: false })
    .body("name", String)
    .exec(async function (name) {
      return await this.parcelService.carryPhoto(name);
    }),
  heardStop: pubsub(cnst.Stop, { guards: [Public], mcp: false })
    .room("room", String)
    .exec(() => {
      return;
    }),
  tellStop: mutation(Boolean, { guards: [Public], mcp: false })
    .body("room", String)
    .body("stop", cnst.Stop)
    .exec(function (room, stop): boolean {
      return this.parcelService.tell(room, stop);
    }),
  keepStop: mutation(Boolean, { guards: [Public], mcp: false })
    .body("name", String)
    .body("stop", cnst.Stop)
    .exec(async function (name, stop): Promise<boolean> {
      return await this.parcelService.keepStop(name, stop);
    }),
  keptStop: query(cnst.Stop, { guards: [Public], nullable: true, mcp: false })
    .param("name", String)
    .exec(async function (name) {
      return await this.parcelService.keptStop(name);
    }),
  keptCount: query(Int, { guards: [Public], mcp: false }).exec(async function () {
    return await this.parcelService.keptCount();
  }),
})) {}
