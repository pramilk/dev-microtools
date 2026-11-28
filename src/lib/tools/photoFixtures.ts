/**
 * Test fixture (not shipped): a minimal JPEG whose EXIF holds a GPS position and a capture time,
 * written byte by byte. Shared by the Photo Location Map's unit, component and e2e tests.
 *
 * @param taken EXIF date, "YYYY:MM:DD HH:MM:SS".
 */
export function geotaggedJpeg(lat: number, lon: number, taken: string): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  const u32 = (n: number) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >>> 24) & 255];
  // IFD0 (2 entries) at 8, Exif IFD (1 entry) at 38, GPS IFD (4 entries) at 56, data after.
  const exifAt = 38;
  const gpsAt = 56;
  const dataAt = gpsAt + 2 + 4 * 12 + 4;
  const latData = dataAt;
  const lonData = latData + 24;
  const dateData = lonData + 24;
  const rational = (v: number) => [...u32(Math.round(Math.abs(v) * 1e6)), ...u32(1e6), ...u32(0), ...u32(1), ...u32(0), ...u32(1)];
  out.push(0x49, 0x49, 42, 0, ...u32(8));
  out.push(...u16(2), ...u16(0x8769), ...u16(4), ...u32(1), ...u32(exifAt), ...u16(0x8825), ...u16(4), ...u32(1), ...u32(gpsAt), ...u32(0));
  out.push(...u16(1), ...u16(0x9003), ...u16(2), ...u32(20), ...u32(dateData), ...u32(0));
  out.push(...u16(4));
  out.push(...u16(1), ...u16(2), ...u32(2), lat < 0 ? 83 : 78, 0, 0, 0);
  out.push(...u16(2), ...u16(5), ...u32(3), ...u32(latData));
  out.push(...u16(3), ...u16(2), ...u32(2), lon < 0 ? 87 : 69, 0, 0, 0);
  out.push(...u16(4), ...u16(5), ...u32(3), ...u32(lonData));
  out.push(...u32(0));
  out.push(...rational(lat), ...rational(lon), ...[...taken].map((c) => c.charCodeAt(0)), 0);
  const tiff = Uint8Array.from(out);
  const len = 2 + 6 + tiff.length;
  return Uint8Array.from([0xff, 0xd8, 0xff, 0xe1, (len >> 8) & 255, len & 255, 69, 120, 105, 102, 0, 0, ...tiff, 0xff, 0xda, 0, 2, 0xff, 0xd9]);
}

