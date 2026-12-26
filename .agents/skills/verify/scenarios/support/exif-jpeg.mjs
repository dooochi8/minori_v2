const TYPE_SIZES = { 2: 1, 3: 2, 4: 4, 5: 8 };

function ifd(entries, start) {
  const sorted = [...entries].sort((a, b) => a.tag - b.tag);
  const table = Buffer.alloc(2 + sorted.length * 12 + 4);
  const extra = [];
  let extraOffset = start + table.length;
  table.writeUInt16BE(sorted.length, 0);
  sorted.forEach((entry, index) => {
    if (!Buffer.isBuffer(entry.value) && typeof entry.value !== "number") throw new Error(`EXIF の項目 ${entry.tag} の値が数でも列でもない`);
    if (Buffer.isBuffer(entry.value) && TYPE_SIZES[entry.type] * entry.count !== entry.value.length) throw new Error(`EXIF の項目 ${entry.tag} の長さが型と合わない`);
    const at = 2 + index * 12;
    const value = Buffer.isBuffer(entry.value) ? entry.value : Buffer.alloc(0);
    table.writeUInt16BE(entry.tag, at);
    table.writeUInt16BE(entry.type, at + 2);
    table.writeUInt32BE(entry.count, at + 4);
    if (typeof entry.value === "number") {
      if (entry.type === 3) table.writeUInt16BE(entry.value, at + 8);
      else table.writeUInt32BE(entry.value, at + 8);
    } else if (value.length <= 4) {
      value.copy(table, at + 8);
    } else {
      table.writeUInt32BE(extraOffset, at + 8);
      extra.push(value);
      extraOffset += value.length;
    }
  });
  return Buffer.concat([table, ...extra]);
}

function rationals(values) {
  const output = Buffer.alloc(values.length * 8);
  values.forEach(([numerator, denominator], index) => {
    output.writeUInt32BE(numerator, index * 8);
    output.writeUInt32BE(denominator, index * 8 + 4);
  });
  return output;
}

export const EXIF_MARKERS = Object.freeze({ make: "MinoriCam", latitude: [35, 41, 2236], longitude: [139, 45, 3384] });

export function gpsLatitudeBytes() {
  return rationals(EXIF_MARKERS.latitude.map((value, index) => [value, index === 2 ? 100 : 1]));
}

export function withCameraExif(jpeg, { orientation }) {
  if (jpeg[0] !== 0xff || jpeg[1] !== 0xd8) throw new Error("JPEG の先頭ではない");
  const make = Buffer.from(`${EXIF_MARKERS.make}\0`, "ascii");
  const ifd0Start = 8;
  const ifd0Size = 2 + 3 * 12 + 4 + make.length;
  const gps = ifd([
    { tag: 0x0001, type: 2, count: 2, value: Buffer.from("N\0", "ascii") },
    { tag: 0x0002, type: 5, count: 3, value: gpsLatitudeBytes() },
    { tag: 0x0003, type: 2, count: 2, value: Buffer.from("E\0", "ascii") },
    { tag: 0x0004, type: 5, count: 3, value: rationals(EXIF_MARKERS.longitude.map((value, index) => [value, index === 2 ? 100 : 1])) },
  ], ifd0Start + ifd0Size);
  const ifd0 = ifd([
    { tag: 0x010f, type: 2, count: make.length, value: make },
    { tag: 0x0112, type: 3, count: 1, value: orientation },
    { tag: 0x8825, type: 4, count: 1, value: ifd0Start + ifd0Size },
  ], ifd0Start);
  const tiff = Buffer.concat([Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8]), ifd0, gps]);
  const payload = Buffer.concat([Buffer.from("Exif\0\0", "ascii"), tiff]);
  const segment = Buffer.alloc(4);
  segment.writeUInt16BE(0xffe1, 0);
  segment.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([jpeg.subarray(0, 2), segment, payload, jpeg.subarray(2)]);
}
