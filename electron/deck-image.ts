/**
 * A key picture as a BMP, for the decks that ask for one.
 *
 * Electron hands us the picture as raw bytes: blue, green, red and alpha per
 * pixel, top row first. A BMP stores its rows bottom up and has no alpha, so the
 * rows are turned around and the alpha byte is dropped.
 */
export function bmpFromBgra(bgra: Buffer, width: number, height: number): Buffer {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new Error('a picture needs a positive width and height');
  }
  const rowBytes = width * 3;
  const padding = (4 - (rowBytes % 4)) % 4;
  const stride = rowBytes + padding;
  const pixels = stride * height;
  const buffer = Buffer.alloc(54 + pixels);

  buffer.write('BM', 0, 'latin1');
  buffer.writeUInt32LE(54 + pixels, 2);
  buffer.writeUInt32LE(54, 10);
  buffer.writeUInt32LE(40, 14);
  buffer.writeInt32LE(width, 18);
  buffer.writeInt32LE(height, 22);
  buffer.writeUInt16LE(1, 26);
  buffer.writeUInt16LE(24, 28);
  buffer.writeUInt32LE(0, 30);
  buffer.writeUInt32LE(pixels, 34);
  buffer.writeInt32LE(2835, 38);
  buffer.writeInt32LE(2835, 42);

  for (let y = 0; y < height; y += 1) {
    const from = (height - 1 - y) * width * 4;
    const to = 54 + y * stride;
    for (let x = 0; x < width; x += 1) {
      const source = from + x * 4;
      const target = to + x * 3;
      buffer[target] = bgra[source] ?? 0;
      buffer[target + 1] = bgra[source + 1] ?? 0;
      buffer[target + 2] = bgra[source + 2] ?? 0;
    }
  }
  return buffer;
}
