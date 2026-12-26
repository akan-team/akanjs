import { describe, expect, it } from "bun:test";
import { crc32 } from "node:zlib";
import { cpuClock } from "../common/cpuClock.spec";

import { blankPhotoPlace, withoutPhotoPlace } from "./photoPlace";
import { photoTakenAt } from "./photoPlace.spec";

describe("blankPhotoPlace", () => {
  for (const order of ["II", "MM"] as const)
    it(`takes the place out of an ${order} photo and leaves the rest as it was`, () => {
      const photo = photoTakenAt({ order, latitude: [37, 30, 44], longitude: [127, 2, 5] });
      const before = Buffer.from(photo.bytes);
      expect(blankPhotoPlace(photo.bytes)).toBe(true);
      expect(photo.placeIn(photo.bytes)).toEqual([]);
      expect(photo.orientationIn(photo.bytes)).toBe(6);
      expect(photo.bytes.length).toBe(before.length);
      expect(photo.bytes.subarray(-photo.pixelBytes)).toEqual(before.subarray(-photo.pixelBytes));
      expect(blankPhotoPlace(Buffer.from(photo.bytes.subarray(-photo.pixelBytes)))).toBe(false);
    });

  it("leaves a PNG whose chunks still match their checksums", async () => {
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    const { tiff } = photoTakenAt({ order: "MM", latitude: [37, 30, 44], longitude: [127, 2, 5] });
    const [size, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    const typed = Buffer.concat([Buffer.from("eXIf"), tiff]);
    size.writeUInt32BE(tiff.length);
    sum.writeUInt32BE(crc32(typed));
    const [headEnd, chunkEnd] = [33, 33 + 12 + tiff.length];
    const photo = Buffer.concat([png.subarray(0, headEnd), size, typed, sum, png.subarray(headEnd)]);
    expect(blankPhotoPlace(photo)).toBe(true);
    expect(photo.subarray(headEnd + 4, chunkEnd - 4)).not.toEqual(typed);
    expect(photo.readUInt32BE(chunkEnd - 4)).toBe(crc32(photo.subarray(headEnd + 4, chunkEnd - 4)));
    expect(Buffer.concat([photo.subarray(0, headEnd), photo.subarray(chunkEnd)])).toEqual(png);
    expect(await new Bun.Image(photo).metadata()).toMatchObject({ width: 1, height: 1 });
  });

  it("blanks the same place written as text", () => {
    const text = `<x:xmpmeta><rdf exif:GPSLatitude="37,30.7N" exif:Make="Phone"><exif:GPSLongitude>127,2.1E</exif:GPSLongitude></rdf></x:xmpmeta>`;
    const photo = Buffer.from(text);
    expect(blankPhotoPlace(photo)).toBe(true);
    expect(photo.toString()).not.toMatch(/37,30|127,2/);
    expect(photo.toString()).toContain(`exif:Make="Phone"`);
    expect(photo.length).toBe(text.length);
  });

  it("reads a file made up to point at itself no longer than a photo", () => {
    const tableOf = (entryNum: number, valueAt: number) => {
      const table = Buffer.alloc(10 + entryNum * 12);
      table.write("II*\0", 0, "latin1");
      table.writeUInt32LE(8, 4);
      table.writeUInt16LE(entryNum, 8);
      for (let at = 10; at < table.length; at += 12) {
        table.writeUInt16LE(0x8825, at);
        table.writeUInt16LE(1, at + 2);
        table.writeUInt32LE(0x7fffffff, at + 4);
        table.writeUInt32LE(valueAt, at + 8);
      }
      return table;
    };
    const headers = Buffer.alloc(8 * 200_000);
    for (let at = 0; at < headers.length; at += 8) {
      headers.write("II*\0", at, "latin1");
      headers.writeUInt32LE(headers.length - at, at + 4);
    }
    const shapes = {
      openText: Buffer.from("<x:xmpmeta".repeat(400_000), "latin1"),
      sharedTable: Buffer.concat([headers, Buffer.alloc(2, 0xff), Buffer.alloc(65_535 * 12, 1)]),
      longValues: Buffer.concat([tableOf(60_000, 1_000_000), Buffer.alloc(8_000_000, 1)]),
    };
    for (const bytes of Object.values(shapes)) {
      const cpuMs = cpuClock();
      blankPhotoPlace(bytes);
      expect(cpuMs()).toBeLessThan(1_000);
    }
  });

  it("survives broken tables and leaves other files alone", async () => {
    for (const bytes of [[], [0x49, 0x49, 0x2a, 0], [0x49, 0x49, 0x2a, 0, 255, 255, 255, 255, 1, 2]])
      expect(blankPhotoPlace(Buffer.from(bytes))).toBe(false);
    const { bytes } = photoTakenAt({ order: "II", latitude: [1, 2, 3], longitude: [4, 5, 6] });
    const document = new File([bytes], "scan.pdf", { type: "application/pdf" });
    expect(await withoutPhotoPlace(document)).toBe(document);
  });
});
