import { MAX_COVER_BYTES, MAX_COVER_EDGE, parseCustomCover } from "@/lib/domain/reading-cover";
import { maxSpineBytes } from "@/lib/domain/reading-extra";

// Check dimensions before the browser allocates a decoded surface. Never feed a
// selected file to the preview directly, even when its MIME type looks valid.
const invalid = (): never => {
  throw new Error("无法识别图片，请使用完整的 JPG、PNG 或 WebP 静态图片。");
};
function checkSize(w: number, h: number) {
  if (
    !w ||
    !h ||
    Math.max(w, h) > 8192 ||
    w * h > 24_000_000 ||
    Math.max(w, h) > 24 * Math.min(w, h)
  ) {
    throw new Error(
      "图片尺寸过大或比例异常。请选用最长边不超过 8192 像素、总像素不超过 2400 万的图片。",
    );
  }
}
function inspect(data: DataView, type: string) {
  const n = data.byteLength;
  if (n < 25) return invalid();
  const u32 = (offset: number) => data.getUint32(offset);
  if (
    type === "image/png" &&
    u32(0) === 0x89504e47 &&
    u32(4) === 0x0d0a1a0a &&
    u32(8) === 13 &&
    u32(12) === 0x49484452 &&
    u32(n - 8) === 0x49454e44
  ) {
    checkSize(u32(16), u32(20));
    for (let i = 33; i + 12 <= n; i += 12 + u32(i)) {
      const tag = u32(i + 4);
      if (tag === 0x6163544c) return invalid(); // acTL (animated PNG)
      if (tag === 0x49444154 && i + 12 + u32(i) <= n) return; // IDAT
    }
  }
  if (type === "image/jpeg" && data.getUint16(0) === 0xffd8 && data.getUint16(n - 2) === 0xffd9) {
    for (let i = 2; i + 9 < n; ) {
      if (data.getUint8(i++) !== 0xff) return invalid();
      while (i < n && data.getUint8(i) === 0xff) i++;
      if (i + 8 > n) return invalid();
      const marker = data.getUint8(i++),
        length = data.getUint16(i);
      if (length < 2 || i + length > n || marker === 0xda) return invalid();
      if (marker >= 0xc0 && marker <= 0xc2)
        return checkSize(data.getUint16(i + 5), data.getUint16(i + 3));
      i += length;
    }
  }
  if (
    type === "image/webp" &&
    u32(0) === 0x52494646 &&
    u32(8) === 0x57454250 &&
    data.getUint32(4, true) + 8 === n
  ) {
    for (let i = 12; i + 8 <= n; ) {
      const tag = u32(i),
        length = data.getUint32(i + 4, true);
      const start = i + 8;
      if (start + length > n) return invalid();
      if (tag === 0x56503858 && length === 10) {
        // VP8X canvas
        if (data.getUint8(start) & 2) return invalid();
        const u24 = (a: number) => data.getUint16(a, true) + (data.getUint8(a + 2) << 16);
        checkSize(u24(start + 4) + 1, u24(start + 7) + 1);
      } else if (tag === 0x56503820 && length >= 10) {
        // VP8
        return checkSize(
          data.getUint16(start + 6, true) & 0x3fff,
          data.getUint16(start + 8, true) & 0x3fff,
        );
      } else if (tag === 0x5650384c && length >= 5 && data.getUint8(start) === 0x2f) {
        // VP8L
        const bits = data.getUint32(start + 1, true);
        return checkSize((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
      }
      i = start + length + (length % 2);
    }
  }
  return invalid();
}

function compress(source: HTMLImageElement, spine: boolean) {
  const w = source.naturalWidth,
    h = source.naturalHeight;
  checkSize(w, h);
  const [x, y, edge, bytes] = spine
    ? [1, 4, 320, maxSpineBytes]
    : [5, 7, MAX_COVER_EDGE, MAX_COVER_BYTES];
  const cropH = Math.min(h, (w * y) / x),
    cropW = (cropH * x) / y;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("当前浏览器无法处理封面。");
  // Re-render the oriented pixels into a fresh canvas. Original file data,
  // embedded metadata and transparent pixels are never stored with the book.
  const units = Math.max(1, Math.floor(Math.min(edge, cropH) / y));
  for (const scale of [1, 0.8, 0.6, 0.4]) {
    const size = Math.max(1, Math.floor(units * scale));
    canvas.width = size * x;
    canvas.height = size * y;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      source,
      (w - cropW) / 2,
      (h - cropH) / 2,
      cropW,
      cropH,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    for (const quality of [0.88, 0.72, 0.56]) {
      const src = canvas.toDataURL("image/jpeg", quality);
      if (src.length <= "data:image/jpeg;base64,".length + 4 * Math.ceil(bytes / 3))
        return parseCustomCover(src);
    }
  }
  throw new Error("封面压缩失败，请换一张图片。");
}

export async function prepareBookCover(file: File, shape: "cover" | "spine" = "cover") {
  if (
    !file.size ||
    file.size > 8 * 1024 * 1024 ||
    !["image/jpeg", "image/png", "image/webp"].includes(file.type)
  )
    throw new Error("请选择不超过 8 MB 的 JPG、PNG 或 WebP 静态图片。");
  inspect(new DataView(await file.arrayBuffer()), file.type);
  const src = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = src;
    await image.decode().catch(invalid);
    return compress(image, shape === "spine");
  } finally {
    URL.revokeObjectURL(src);
  }
}
