interface PhotoPlace {
  order: "II" | "MM";
  latitude: [number, number, number];
  longitude: [number, number, number];
}

/** A tiny JPEG as a phone writes it: turned on its side, with the GPS table of where it was taken. */
export const photoTakenAt = ({ order, latitude, longitude }: PhotoPlace) => {
  const isLittle = order === "II";
  const short = (value: number) => {
    const bytes = Buffer.alloc(2);
    if (isLittle) bytes.writeUInt16LE(value);
    else bytes.writeUInt16BE(value);
    return bytes;
  };
  const long = (value: number) => {
    const bytes = Buffer.alloc(4);
    if (isLittle) bytes.writeUInt32LE(value);
    else bytes.writeUInt32BE(value);
    return bytes;
  };
  const entry = (tag: number, type: number, count: number, value: Buffer) =>
    Buffer.concat([short(tag), short(type), long(count), value, Buffer.alloc(4 - value.length)]);
  const rationals = (parts: number[]) => Buffer.concat(parts.flatMap((part) => [long(part), long(1)]));
  const [gpsAt, latitudeAt, longitudeAt] = [38, 92, 116];
  const tiff = Buffer.concat([
    Buffer.from(isLittle ? "II*\0" : "MM\0*", "latin1"),
    long(8),
    ...[short(2), entry(0x0112, 3, 1, short(6)), entry(0x8825, 4, 1, long(gpsAt)), long(0)],
    ...[short(4), entry(1, 2, 2, Buffer.from("N\0")), entry(2, 5, 3, long(latitudeAt))],
    ...[entry(3, 2, 2, Buffer.from("E\0")), entry(4, 5, 3, long(longitudeAt)), long(0)],
    ...[rationals(latitude), rationals(longitude)],
  ]);
  const exif = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
  const length = Buffer.alloc(2);
  length.writeUInt16BE(exif.length + 2);
  const pixels = Buffer.from(
    "/9sAQwADAgICAgIDAgICAwMDAwQGBAQEBAQIBgYFBgkICgoJCAkJCgwPDAoLDgsJCQ0RDQ4PEBAREAoMEhMSEBMPEBAQ/8kACwgAAQABAQERAP/MAAYAEBAF/9oACAEBAAA/ANIP/9k=",
    "base64",
  );
  const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), length, exif, pixels]);
  const tiffAt = bytes.length - pixels.length - tiff.length;
  const read16 = (photo: Buffer, at: number) =>
    isLittle ? photo.readUInt16LE(tiffAt + at) : photo.readUInt16BE(tiffAt + at);
  const read32 = (photo: Buffer, at: number) =>
    isLittle ? photo.readUInt32LE(tiffAt + at) : photo.readUInt32BE(tiffAt + at);
  return {
    bytes,
    tiff: Buffer.from(tiff),
    pixelBytes: pixels.length,
    orientationIn: (photo: Buffer) => read16(photo, 10 + 8),
    placeIn: (photo: Buffer) =>
      [latitudeAt, latitudeAt + 8, latitudeAt + 16, longitudeAt, longitudeAt + 8, longitudeAt + 16]
        .map((at) => read32(photo, at))
        .filter((part) => part !== 0),
  };
};
