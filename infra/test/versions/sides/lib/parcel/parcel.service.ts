import { SideLog } from "@apps/sides/srvkit";
import { Int } from "akanjs/base";
import { type AkanJobOptions, serve } from "akanjs/service";

import * as cnst from "../cnst";
import * as db from "../db";
import type * as sig from "../sig";
import type * as srv from "../srv";

export class ParcelService extends serve(db.parcel, ({ plug, service, signal, memory }) => ({
  fileService: service<srv.shared.FileService>(),
  parcelSignal: signal<sig.Parcel>(),
  lastStops: memory(Map, { of: cnst.Stop }),
  opened: memory(Int, { default: 0 }),
})) {
  async add(title: string, shelf: string) {
    return await this.createParcel({ title, shelf, status: "waiting", tags: [], weights: new Map(), stops: [] });
  }
  async bump(parcelId: string) {
    return await this.changeParcel(parcelId, (parcel) => parcel.set({ count: parcel.count + 1 }));
  }
  async carry(name: string, stop: db.Stop, at: Date, option: AkanJobOptions = {}) {
    const job = await this.parcelSignal.carryParcel(
      name,
      stop as never,
      [stop] as never,
      at as never,
      "sent",
      7,
      new Uint8Array([104, 105]) as never,
      (name.endsWith("null") ? null : undefined) as never,
      option,
    );
    return String(job.id);
  }
  async carryPhoto(name: string): Promise<string> {
    const photo = await this.fileService.createFile({
      filename: "photo.png",
      mimetype: "image/png",
      encoding: "7bit",
      imageSize: [4, 3],
      url: "/photo.png",
      size: 12,
    });
    return String((await this.parcelSignal.carryPhoto(name, photo as never)).id);
  }
  carried(name: string, args: unknown[]) {
    SideLog.say(`job ${name}`, args);
    return true;
  }
  tell(room: string, stop: db.Stop) {
    this.parcelSignal.heardStop(room, stop as never);
    return true;
  }
  async keepStop(name: string, stop: db.Stop) {
    await this.lastStops.set(name, stop as never);
    await this.opened.set((await this.opened.get()) + 1);
    return true;
  }
  async keptStop(name: string) {
    return (await this.lastStops.get(name)) ?? null;
  }
  async keptCount() {
    return await this.opened.get();
  }
  tick(name: string) {
    SideLog.say(name, Date.now());
  }
}
