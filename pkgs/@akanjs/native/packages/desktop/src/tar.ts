// The tar of a desktop release, packed by the CLI and unpacked by the installed app (plugins/updates), in the process
// itself. A system's tar changes the names it unpacks: Windows' tar.exe reads them in the PC's own code page and skips a
// name that has a letter outside it, and macOS' decomposes "é" and "한", which the code signature then does not match.
//
// Written: ustar, with a pax `path` / `linkpath` for a name its header does not hold. Read: that, and what the tars that
// packed earlier releases write (bsdtar's hard links and pax sparse files, GNU tar's long names).

import { closeSync, lstatSync, openSync, readdirSync, readlinkSync, readSync } from "node:fs";
import { copyFile, mkdir, open, symlink } from "node:fs/promises";
import { join } from "node:path";
import type { DesktopOs } from "../../core/src/boot.ts";

const BLOCK = 512;
const NAME_BYTES = 100;
/** The size field holds 11 octal digits. */
const MAX_SIZE = 8 ** 11 - 1;

const padded = (size: number) => Math.ceil(size / BLOCK) * BLOCK;
const text = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("utf8");

type EntryType = "0" | "2" | "5" | "x";

function header(type: EntryType, name: string, { mode = 0o644, size = 0, mtime = 0, link = "" } = {}): Buffer {
  const block = Buffer.alloc(BLOCK);
  const octal = (value: number, at: number, width: number) =>
    block.write(`${value.toString(8).padStart(width - 1, "0")}\0`, at, width, "latin1");
  Buffer.from(name).copy(block, 0, 0, NAME_BYTES);
  octal(mode, 100, 8);
  octal(0, 108, 8);
  octal(0, 116, 8);
  octal(size, 124, 12);
  octal(mtime, 136, 12);
  block.write("        ", 148, 8, "latin1");
  block.write(type, 156, 1, "latin1");
  Buffer.from(link).copy(block, 157, 0, NAME_BYTES);
  block.write("ustar\0", 257, 6, "latin1");
  block.write("00", 263, 2, "latin1");
  const checksum = block.reduce((sum, byte) => sum + byte, 0);
  block.write(`${checksum.toString(8).padStart(6, "0")}\0 `, 148, 8, "latin1");
  return block;
}

/** A record's length counts its own digits: `<length> <key>=<value>\n`. */
function paxRecord(key: string, value: string): string {
  const body = Buffer.byteLength(` ${key}=${value}\n`);
  let length = body + 1;
  while (body + String(length).length !== length) length = body + String(length).length;
  return `${length} ${key}=${value}\n`;
}

//? The header's name is bytes without a character set, which Windows' and macOS' tar guess. GNU tar takes them as they
//? are, and a pax name into the letters of the user's locale.
const fitsHeader = (name: string, os: DesktopOs) =>
  Buffer.byteLength(name) <= NAME_BYTES && (os === "linux" || /^[\x20-\x7e]*$/.test(name));

/** The app folder `app` as a tar whose one top folder is `top`: the same files make the same bytes on every host. */
export function packTar(app: string, top: string, os: DesktopOs): Uint8Array<ArrayBuffer> {
  const parts: { head: Buffer; file?: string; size: number }[] = [];
  const add = (path: string, name: string) => {
    const stat = lstatSync(path);
    const type = stat.isDirectory() ? "5" : stat.isSymbolicLink() ? "2" : stat.isFile() ? "0" : null;
    if (!type) throw new Error(`${path} is no file, folder or symbolic link, and a release holds nothing else`);
    const size = type === "0" ? stat.size : 0;
    if (size > MAX_SIZE) throw new Error(`${path} is ${size} bytes, more than a release's file may have`);
    const entry = type === "5" ? `${name}/` : name;
    const target = type === "2" ? readlinkSync(path) : "";
    const link = process.platform === "win32" ? target.replaceAll("\\", "/") : target;
    const records = [
      ...(fitsHeader(entry, os) ? [] : [paxRecord("path", entry)]),
      ...(fitsHeader(link, os) ? [] : [paxRecord("linkpath", link)]),
    ];
    //? Apps from before this file existed unpack with macOS' tar, which leaves a name as it is only under this record.
    if (records.length && os === "macos") records.unshift(paxRecord("hdrcharset", "BINARY"));
    const pax = Buffer.from(records.join(""));
    const mtime = Math.max(0, Math.floor(stat.mtimeMs / 1000));
    const head = header(type, entry, { mode: stat.mode & 0o777, size, mtime, link });
    parts.push({
      head: pax.length
        ? Buffer.concat([
            header("x", "PaxHeader", { size: pax.length }),
            pax,
            Buffer.alloc(padded(pax.length) - pax.length),
            head,
          ])
        : head,
      size,
      ...(type === "0" ? { file: path } : {}),
    });
    if (type === "5") for (const child of readdirSync(path).sort()) add(join(path, child), `${name}/${child}`);
  };
  add(app, top);

  const tar = new Uint8Array(parts.reduce((sum, { head, size }) => sum + head.length + padded(size), 2 * BLOCK));
  let at = 0;
  for (const { head, file, size } of parts) {
    tar.set(head, at);
    at += head.length;
    if (file) readInto(file, tar.subarray(at, at + size));
    at += padded(size);
  }
  return tar;
}

function readInto(file: string, into: Uint8Array): void {
  const fd = openSync(file, "r");
  try {
    let read = 0;
    for (let n = -1; n !== 0 && read < into.length; read += n) n = readSync(fd, into, read, into.length - read, null);
    if (read !== into.length || readSync(fd, new Uint8Array(1), 0, 1, null) !== 0)
      throw new Error(`${file} changed while it was packed`);
  } finally {
    closeSync(fd);
  }
}

interface Entry {
  name: string;
  type: string;
  mode: number;
  mtime: number;
  link: string;
  data: Uint8Array;
}

const field = (bytes: Uint8Array) => text(bytes).replace(/\0[\s\S]*$/, "");

function numeric(bytes: Uint8Array): number {
  //? GNU's base-256 form, for what the octal digits cannot hold.
  if ((bytes[0] ?? 0) & 0x80) return bytes.subarray(1).reduce((value, byte) => value * 256 + byte, 0);
  return Number.parseInt(field(bytes).trim() || "0", 8);
}

function paxRecords(data: Uint8Array): Record<string, string> {
  const records: Record<string, string> = {};
  for (let at = 0; at < data.length;) {
    const space = data.indexOf(0x20, at);
    const end = at + Number(text(data.subarray(at, space)));
    if (space < 0 || !(end > space) || end > data.length) throw new Error("a pax header is damaged");
    const record = text(data.subarray(space + 1, end - 1));
    const equals = record.indexOf("=");
    records[record.slice(0, equals)] = record.slice(equals + 1);
    at = end;
  }
  return records;
}

/** pax sparse 1.0: the count of segments and each one's offset and size as lines, padded to a block, then their bytes. */
function filled(data: Uint8Array, size: number): Uint8Array {
  let at = 0;
  const line = () => {
    const end = data.indexOf(0x0a, at);
    const value = end < 0 ? Number.NaN : Number(text(data.subarray(at, end)));
    if (!Number.isSafeInteger(value) || value < 0) throw new Error("a sparse file's map is damaged");
    at = end + 1;
    return value;
  };
  const segments = Array.from({ length: line() }, () => ({ offset: line(), size: line() }));
  at = padded(at);
  const file = new Uint8Array(size);
  for (const segment of segments) {
    file.set(data.subarray(at, at + segment.size), segment.offset);
    at += segment.size;
  }
  return file;
}

function* entriesOf(tar: Uint8Array): Generator<Entry> {
  let pax: Record<string, string> = {};
  let long: { name?: string; link?: string } = {};
  for (let at = 0; at + BLOCK <= tar.length;) {
    const block = tar.subarray(at, at + BLOCK);
    if (block.every((byte) => byte === 0)) return;
    const type = String.fromCharCode(block[156] || 0x30);
    const size = pax.size === undefined ? numeric(block.subarray(124, 136)) : Number(pax.size);
    const data = tar.subarray(at + BLOCK, at + BLOCK + size);
    if (data.length !== size) throw new Error("it is cut short");
    at += BLOCK + padded(size);
    if (type === "x") pax = paxRecords(data);
    else if (type === "L") long.name = field(data);
    else if (type === "K") long.link = field(data);
    else {
      const ustar = field(block.subarray(257, 263)) === "ustar";
      const prefix = ustar ? field(block.subarray(345, 500)) : "";
      const name = field(block.subarray(0, NAME_BYTES));
      const sparse = pax["GNU.sparse.major"] === "1";
      yield {
        name: pax["GNU.sparse.name"] ?? pax.path ?? long.name ?? (prefix ? `${prefix}/${name}` : name),
        type,
        mode: numeric(block.subarray(100, 108)),
        mtime: Number(pax.mtime ?? numeric(block.subarray(136, 148))),
        link: pax.linkpath ?? long.link ?? field(block.subarray(157, 257)),
        data: sparse ? filled(data, Number(pax["GNU.sparse.realsize"])) : data,
      };
      pax = {};
      long = {};
    }
  }
  throw new Error("it is cut short");
}

function inside(folder: string, name: string): string {
  const parts = name.split("/").filter((part) => part !== "" && part !== ".");
  if (name.startsWith("/") || parts.includes("..") || (process.platform === "win32" && /[\\:]/.test(name)))
    throw new Error(`${JSON.stringify(name)} leads out of the folder it is unpacked into`);
  return join(folder, ...parts);
}

/** Unpacks `tar` into the existing folder `into`, its names as they were packed. */
export async function unpackTar(tar: Uint8Array, into: string): Promise<void> {
  const links: [target: string, path: string][] = [];
  for (const { name, type, mode, mtime, link, data } of entriesOf(tar)) {
    const path = inside(into, name);
    if (type === "5") await mkdir(path, { recursive: true, mode: (mode & 0o777) | 0o700 });
    //? Made once every file is there: no file is then written through a link, wherever it leads.
    else if (type === "2") links.push([link, path]);
    else if (type === "1") await copyFile(inside(into, link), path);
    else if (type === "0" || type === "7") {
      const file = await open(path, "w", mode & 0o777);
      try {
        await file.writeFile(data);
        await file.utimes(mtime, mtime);
      } finally {
        await file.close();
      }
    } else throw new Error(`${JSON.stringify(name)} is of type ${JSON.stringify(type)}, which no release holds`);
  }
  for (const [target, path] of links) await symlink(target, path);
}
