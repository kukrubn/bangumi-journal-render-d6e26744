import { AppError } from "./library.ts";

export const MAX_COVER_BYTES = 48 * 1024;
export const MAX_COVER_EDGE = 560;
const prefix = "data:image/jpeg;base64,";
const maxEncoded = 4 * Math.ceil(MAX_COVER_BYTES / 3);

function invalid(): never {
  throw new AppError(422, "自定义封面须为最长边不超过 560 像素、大小不超过 48 KiB 的 JPEG 图片");
}

// This synchronous check also runs in the browser during offline edits and JSON imports.
// Inspect the actual JPEG frame and scan boundaries. MIME and the first bytes alone are
// insufficient to distinguish a valid canvas export from a renamed or truncated file.
function checkJpeg(bytes: string) {
  const byte = (i: number) => bytes.charCodeAt(i);
  const word = (i: number) => byte(i) * 256 + byte(i + 1);
  if (word(0) !== 0xffd8) invalid();
  const channels = new Set<number>();
  let tables = false,
    huffman = false,
    scan = false;
  let offset = 2;
  while (offset < bytes.length) {
    if (byte(offset++) !== 0xff) invalid();
    while (byte(offset) === 0xff) offset++;
    const marker = byte(offset++);
    if (marker === 0xd9) {
      if (!scan || offset !== bytes.length) invalid();
      return;
    }
    const length = word(offset),
      start = offset + 2,
      end = offset + length;
    if (!(length >= 2 && end <= bytes.length)) invalid();
    offset = end;
    if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      const height = word(start + 1),
        width = word(start + 3),
        count = byte(start + 5);
      if (
        channels.size ||
        byte(start) !== 8 ||
        ![1, 3, 4].includes(count) ||
        length !== 8 + 3 * count ||
        !height ||
        !width ||
        Math.max(height, width) > MAX_COVER_EDGE
      )
        invalid();
      for (let i = start + 6; i < end; i += 3) channels.add(byte(i));
      if (channels.size !== count) invalid();
    } else if (marker === 0xdb) {
      let i = start;
      while (i < end) {
        const spec = byte(i++);
        if ((spec & 15) > 3 || spec >> 4 > 1) invalid();
        i += spec >> 4 ? 128 : 64;
      }
      if (i !== end || start === end) invalid();
      tables = true;
    } else if (marker === 0xc4) {
      let i = start;
      while (i < end) {
        const spec = byte(i++);
        if ((spec & 15) > 3 || spec >> 4 > 1 || i + 16 > end) invalid();
        let symbols = 0;
        for (let j = 0; j < 16; j++) symbols += byte(i++);
        if (symbols === 0 || symbols > 256) invalid();
        i += symbols;
      }
      if (i !== end || start === end) invalid();
      huffman = true;
    } else if (marker === 0xda) {
      const count = byte(start);
      if (!tables || !huffman || !count || count > channels.size || length !== 6 + 2 * count)
        invalid();
      for (let i = 0; i < count; i++) if (!channels.has(byte(start + 1 + 2 * i))) invalid();
      // FF 00 is an escaped data byte; restart markers are part of the scan.
      scan = true;
      while (true) {
        const next = bytes.indexOf("\xff", offset);
        if (next < 0) invalid();
        const tag = byte(next + 1);
        if (tag !== 0 && !(tag >= 0xd0 && tag <= 0xd7)) {
          if (next === end) invalid();
          offset = next;
          break;
        }
        offset = next + 2;
      }
    } else if (marker === 0xdd) {
      if (length !== 4) invalid();
    } else if (marker !== 0xfe && !(marker >= 0xe0 && marker <= 0xef)) invalid();
  }
  invalid();
}

export function parseCustomCover(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > prefix.length + maxEncoded || !raw.startsWith(prefix))
    invalid();
  const encoded = raw.slice(prefix.length);
  if (!encoded || encoded.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) invalid();
  let bytes: string;
  try {
    bytes = atob(encoded);
  } catch {
    invalid();
  }
  if (bytes.length > MAX_COVER_BYTES || btoa(bytes) !== encoded) invalid();
  checkJpeg(bytes);
  return raw;
}
