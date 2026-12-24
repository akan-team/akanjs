import { crc32 } from "node:zlib";

const gpsTag = 0x8825;
const pngSignature = Buffer.from("89504e470d0a1a0a", "hex");
// Security: far past what a camera writes. A file made up to point at itself over and over is read this far and no more.
const most = { blocks: 64, entries: 512, valueBytes: 4096 };
const entryBytes = 12;
// TIFF value sizes by type number: BYTE, ASCII, SHORT, LONG, RATIONAL, then the signed and floating ones.
const typeBytes = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8];
const tiffHeaders = [Buffer.from("II*\0", "latin1"), Buffer.from("MM\0*", "latin1")];
const xmpPlace = /GPS(?:Latitude|Longitude|DestLatitude|DestLongitude|Altitude)(?:>|\s*=\s*["'])([^<"']*)/g;

/**
 * Blanks where a photo was taken, in place, and answers whether there was anything to blank. Phones write it as a
 * GPS table inside a TIFF block, which JPEG, HEIC, WebP and AVIF all embed as it is, so the table is looked for in the
 * bytes and no format is parsed: size, pixels and orientation stay as they were.
 */
export const blankPhotoPlace = (photo: Buffer) => {
  let isFound = false;
  for (const [idx, header] of tiffHeaders.entries()) {
    let at = photo.indexOf(header);
    for (let seen = 0; at >= 0 && seen < most.blocks; seen += 1) {
      isFound = blankGpsTable(photo.subarray(at), idx === 0) || isFound;
      at = photo.indexOf(header, at + 1);
    }
  }
  isFound = blankXmpPlace(photo) || isFound;
  if (isFound) resealPng(photo);
  return isFound;
};

//? A PNG chunk ends in a checksum of itself, and a reader drops a picture whose metadata no longer matches it.
const resealPng = (photo: Buffer) => {
  if (!photo.subarray(0, pngSignature.length).equals(pngSignature)) return;
  for (let at = pngSignature.length; at + 12 <= photo.length;) {
    const end = at + 8 + photo.readUInt32BE(at);
    if (end + 4 > photo.length) return;
    if (["eXIf", "iTXt"].includes(photo.toString("latin1", at + 4, at + 8)))
      photo.writeUInt32BE(crc32(photo.subarray(at + 4, end)), end);
    at = end + 4;
  }
};

export const withoutPhotoPlace = async (file: File) => {
  if (!file.type.startsWith("image/")) return file;
  const photo = Buffer.from(await file.arrayBuffer());
  if (!blankPhotoPlace(photo)) return file;
  return new File([photo], file.name, { type: file.type, lastModified: file.lastModified });
};

const blankGpsTable = (tiff: Buffer, isLittle: boolean) => {
  const short = (at: number) => (isLittle ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const long = (at: number) => (isLittle ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const entriesOf = (table: number) => {
    if (table < 8 || table + 2 > tiff.length) return [];
    const from = table + 2;
    const num = Math.min(short(table), Math.floor((tiff.length - from) / entryBytes), most.entries);
    return Array.from({ length: num }, (_, idx) => from + idx * entryBytes);
  };
  if (tiff.length < 8) return false;
  const pointer = entriesOf(long(4)).find((entry) => short(entry) === gpsTag);
  if (pointer === undefined) return false;
  const table = long(pointer + 8);
  for (const entry of entriesOf(table)) {
    const size = Math.min((typeBytes[short(entry + 2)] ?? 0) * long(entry + 4), most.valueBytes);
    const valueAt = long(entry + 8);
    if (size > 4 && valueAt < tiff.length) tiff.fill(0, valueAt, Math.min(tiff.length, valueAt + size));
    tiff.fill(0, entry, entry + entryBytes);
  }
  if (table >= 8 && table + 2 <= tiff.length) tiff.fill(0, table, table + 2);
  return true;
};

const blankXmpPlace = (photo: Buffer) => {
  let isFound = false;
  let end = 0;
  for (let at = photo.indexOf("<x:xmpmeta"); at >= 0; at = photo.indexOf("<x:xmpmeta", end)) {
    const closeAt = photo.indexOf("</x:xmpmeta>", at);
    end = closeAt < 0 ? photo.length : closeAt;
    const text = photo.toString("latin1", at, end);
    for (const { 0: found, 1: value, index } of text.matchAll(xmpPlace)) {
      const valueAt = at + index + found.length - value.length;
      photo.fill(" ", valueAt, valueAt + value.length);
      isFound = true;
    }
  }
  return isFound;
};
