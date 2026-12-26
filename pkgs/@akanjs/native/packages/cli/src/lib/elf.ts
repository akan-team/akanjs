const LOAD = 1;

/** The smallest alignment of a 64-bit library's loaded segments; null for any other file. */
export function loadAlignment(bytes: Uint8Array): number | null {
  const elf64 = bytes.length >= 64 && [0x7f, 0x45, 0x4c, 0x46, 2].every((byte, i) => bytes[i] === byte);
  if (!elf64) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const [table, size, count] = [
    Number(view.getBigUint64(32, true)),
    view.getUint16(54, true),
    view.getUint16(56, true),
  ];
  const aligned: number[] = [];
  for (let at = table; at < table + size * count && at + 56 <= bytes.length; at += size)
    if (view.getUint32(at, true) === LOAD) aligned.push(Number(view.getBigUint64(at + 48, true)));
  return aligned.length ? Math.min(...aligned) : null;
}
