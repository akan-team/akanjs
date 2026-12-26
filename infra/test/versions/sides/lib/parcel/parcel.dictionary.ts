import { modelDictionary } from "akanjs/dictionary";

import type { Parcel, ParcelInsight, ParcelStatus } from "./parcel.constant";
import type { ParcelFilter } from "./parcel.document";
import type { ParcelEndpoint, ParcelSlice } from "./parcel.signal";

export const dictionary = modelDictionary(["en", "ko"])
  .of((t) => t(["Parcel", "Parcel"]).desc(["Parcel", "Parcel"]))
  .model<Parcel>((t) => ({
    title: t(["title", "title"]).desc(["title", "title"]),
    shelf: t(["shelf", "shelf"]).desc(["shelf", "shelf"]),
    status: t(["status", "status"]).desc(["status", "status"]),
    sendAt: t(["sendAt", "sendAt"]).desc(["sendAt", "sendAt"]),
    tags: t(["tags", "tags"]).desc(["tags", "tags"]),
    weights: t(["weights", "weights"]).desc(["weights", "weights"]),
    stops: t(["stops", "stops"]).desc(["stops", "stops"]),
    photo: t(["photo", "photo"]).desc(["photo", "photo"]),
    count: t(["count", "count"]).desc(["count", "count"]),
  }))
  .insight<ParcelInsight>((t) => ({ count: t(["count", "count"]).desc(["count", "count"]) }))
  .query<ParcelFilter>((fn) => ({
    onShelf: fn(["onShelf", "onShelf"]).arg((t) => ({ shelf: t(["shelf", "shelf"]).desc(["shelf", "shelf"]) })),
    named: fn(["named", "named"]).arg((t) => ({ text: t(["text", "text"]).desc(["text", "text"]) })),
  }))
  .sort<ParcelFilter>((t) => ({}))
  .enum<ParcelStatus>("parcelStatus", (t) => ({
    waiting: t(["waiting", "waiting"]).desc(["waiting", "waiting"]),
    sent: t(["sent", "sent"]).desc(["sent", "sent"]),
    lost: t(["lost", "lost"]).desc(["lost", "lost"]),
  }))
  .slice<ParcelSlice>((fn) => ({
    onShelf: fn(["onShelf", "onShelf"])
      .desc(["onShelf", "onShelf"])
      .arg((t) => ({ shelf: t(["shelf", "shelf"]).desc(["shelf", "shelf"]) })),
    named: fn(["named", "named"])
      .desc(["named", "named"])
      .arg((t) => ({ text: t(["text", "text"]).desc(["text", "text"]) })),
  }))
  .endpoint<ParcelEndpoint>((fn) => ({
    whichSide: fn(["whichSide", "whichSide"]).desc(["whichSide", "whichSide"]),
    cachedStop: fn(["cachedStop", "cachedStop"])
      .desc(["cachedStop", "cachedStop"])
      .arg((t) => ({ name: t(["name", "name"]).desc(["name", "name"]) })),
    limitedParcel: fn(["limitedParcel", "limitedParcel"]).desc(["limitedParcel", "limitedParcel"]),
    addParcelOnce: fn(["addParcelOnce", "addParcelOnce"])
      .desc(["addParcelOnce", "addParcelOnce"])
      .arg((t) => ({ title: t(["title", "title"]).desc(["title", "title"]) })),
    bumpParcel: fn(["bumpParcel", "bumpParcel"])
      .desc(["bumpParcel", "bumpParcel"])
      .arg((t) => ({ parcelId: t(["parcelId", "parcelId"]).desc(["parcelId", "parcelId"]) })),
    carry: fn(["carry", "carry"])
      .desc(["carry", "carry"])
      .arg((t) => ({
        name: t(["name", "name"]).desc(["name", "name"]),
        stop: t(["stop", "stop"]).desc(["stop", "stop"]),
        at: t(["at", "at"]).desc(["at", "at"]),
        delay: t(["delay", "delay"]).desc(["delay", "delay"]),
      })),
    carryPhoto: fn(["carryPhoto", "carryPhoto"])
      .desc(["carryPhoto", "carryPhoto"])
      .arg((t) => ({ name: t(["name", "name"]).desc(["name", "name"]) })),
    heardStop: fn(["heardStop", "heardStop"])
      .desc(["heardStop", "heardStop"])
      .arg((t) => ({ room: t(["room", "room"]).desc(["room", "room"]) })),
    tellStop: fn(["tellStop", "tellStop"])
      .desc(["tellStop", "tellStop"])
      .arg((t) => ({
        room: t(["room", "room"]).desc(["room", "room"]),
        stop: t(["stop", "stop"]).desc(["stop", "stop"]),
      })),
    keepStop: fn(["keepStop", "keepStop"])
      .desc(["keepStop", "keepStop"])
      .arg((t) => ({
        name: t(["name", "name"]).desc(["name", "name"]),
        stop: t(["stop", "stop"]).desc(["stop", "stop"]),
      })),
    keptStop: fn(["keptStop", "keptStop"])
      .desc(["keptStop", "keptStop"])
      .arg((t) => ({ name: t(["name", "name"]).desc(["name", "name"]) })),
    keptCount: fn(["keptCount", "keptCount"]).desc(["keptCount", "keptCount"]),
  }))
  .error({})
  .translate({});
