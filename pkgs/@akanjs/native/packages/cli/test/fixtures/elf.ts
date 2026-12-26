/** The head of a 64-bit library with one loaded segment, aligned as asked. */
export function elf64(align: number): Uint8Array {
  const view = new DataView(new ArrayBuffer(120));
  for (const [i, byte] of [0x7f, 0x45, 0x4c, 0x46, 2].entries()) view.setUint8(i, byte);
  view.setBigUint64(32, 64n, true);
  view.setUint16(54, 56, true);
  view.setUint16(56, 1, true);
  view.setUint32(64, 1, true);
  view.setBigUint64(64 + 48, BigInt(align), true);
  return new Uint8Array(view.buffer);
}
