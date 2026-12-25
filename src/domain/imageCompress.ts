/**
 * 移动端拍照与相册图片上传前自动压缩：
 * 仅对大于 500 KB 且非 GIF/SVG/HEIC 的静态光栅图在离屏 Canvas 等比缩放至最长边 ≤ 1920px（质量 0.85），
 * 仅在压缩后体积确有减小且无解码异常时采用，否则透明回退原文件。
 */

const COMPRESS_MIN_BYTES = 500 * 1024;
const MAX_LONG_EDGE_PX = 1920;
const OUTPUT_QUALITY = 0.85;

const IMAGE_EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  heic: 'image/heic',
  heif: 'image/heif',
};

const IMAGE_MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

/** 从文件名与原始 MIME 推断规范的图片 MIME 类型（支持 bmp / avif，未知时返回空字符串） */
export function inferImageMime(fileName: string, rawMime?: string): string {
  const mime = (rawMime || '').trim().toLowerCase();
  if (mime === 'image/jpg') {
    return 'image/jpeg';
  }
  if (mime.startsWith('image/')) {
    return mime;
  }
  const match = (fileName || '').trim().toLowerCase().match(/\.([a-z0-9]+)$/);
  if (match && match[1] in IMAGE_EXT_TO_MIME) {
    return IMAGE_EXT_TO_MIME[match[1]];
  }
  return '';
}

/** 从文件名与 MIME 推断规范附件扩展名（如 jpeg → jpg，缺失扩展名时按 MIME 回退，兜底 png） */
export function inferImageExt(fileName: string, rawMime?: string): string {
  const match = (fileName || '').trim().toLowerCase().match(/\.([a-z0-9]+)$/);
  if (match) {
    const rawExt = match[1];
    if (rawExt === 'jpeg') return 'jpg';
    if (rawExt in IMAGE_EXT_TO_MIME && rawExt !== 'svg') return rawExt;
  }
  const mime = (rawMime || '').trim().toLowerCase();
  if (mime in IMAGE_MIME_TO_EXT) {
    return IMAGE_MIME_TO_EXT[mime];
  }
  return 'png';
}

/** 判断文件是否为适合 Canvas 静态压缩的图片类型（跳过 GIF 动图、SVG 矢量与浏览器原生解码不稳定的 HEIC） */
export function isEligibleStaticImage(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (mime === 'image/gif' || mime === 'image/svg+xml' || mime === 'image/heic' || mime === 'image/heif') {
    return false;
  }
  if (/\.(gif|svg|heic|heif)$/i.test(name)) {
    return false;
  }
  if (mime.startsWith('image/')) {
    return true;
  }
  return /\.(jpe?g|png|webp|bmp|avif)$/i.test(name);
}

/** 根据实际压缩输出 MIME 精确映射文件扩展名，避免浏览器回退 PNG 时被错命名为 jpg */
function renameWithExt(rawName: string, outMime: string): string {
  const lower = outMime.toLowerCase();
  let ext = 'jpg';
  if (lower === 'image/webp') {
    ext = 'webp';
  } else if (lower === 'image/png') {
    ext = 'png';
  } else if (lower === 'image/avif') {
    ext = 'avif';
  } else if (lower === 'image/bmp') {
    ext = 'bmp';
  }
  const base = (rawName || 'photo').replace(/\.[^.]+$/, '') || 'photo';
  return `${base}.${ext}`;
}

/** 安全调用 canvas.toBlob，遇到浏览器不支持的编码格式或异常时返回 null */
function encodeCanvasBlob(
  canvas: HTMLCanvasElement,
  mime: string,
  quality: number,
): Promise<Blob | null> {
  return new Promise<Blob | null>((resolve) => {
    try {
      canvas.toBlob((res) => resolve(res), mime, quality);
    } catch {
      resolve(null);
    }
  });
}

/** 在最大边不超过 256px 的微型离屏画布上采样检测图像透明通道，显著降低移动端内存峰值 */
function hasTransparentPixels(source: CanvasImageSource, width: number, height: number): boolean {
  const MAX_PROBE_EDGE = 256;
  const probeCanvas = document.createElement('canvas');
  try {
    const scale = Math.min(1, MAX_PROBE_EDGE / Math.max(width, height));
    const pw = Math.max(1, Math.round(width * scale));
    const ph = Math.max(1, Math.round(height * scale));
    probeCanvas.width = pw;
    probeCanvas.height = ph;
    const probeCtx = probeCanvas.getContext('2d');
    if (!probeCtx) {
      return true;
    }
    probeCtx.drawImage(source, 0, 0, pw, ph);
    const data = probeCtx.getImageData(0, 0, pw, ph).data;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  } finally {
    probeCanvas.width = 0;
    probeCanvas.height = 0;
  }
}

/** 将静态图片加载为可绘制源并返回宽高及释放句柄 */
async function decodeImageSource(
  file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => {
        try {
          bitmap.close();
        } catch {
          // 忽略位图句柄释放异常
        }
      },
    };
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });
    return {
      source: img,
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/** 在上传前对手机拍照大图做自动尺寸收敛与有损压缩，异常或体积未减小时透明透传原文件 */
export async function compressImageBeforeUpload(file: File): Promise<File> {
  if (typeof document === 'undefined' || file.size <= COMPRESS_MIN_BYTES || !isEligibleStaticImage(file)) {
    return file;
  }

  let decoded: { source: CanvasImageSource; width: number; height: number; cleanup: () => void } | null =
    null;
  let canvas: HTMLCanvasElement | null = null;
  try {
    decoded = await decodeImageSource(file);
    const { width, height } = decoded;
    if (width <= 0 || height <= 0) {
      return file;
    }

    const maxEdge = Math.max(width, height);
    let targetW = width;
    let targetH = height;
    if (maxEdge > MAX_LONG_EDGE_PX) {
      const ratio = MAX_LONG_EDGE_PX / maxEdge;
      targetW = Math.max(1, Math.round(width * ratio));
      targetH = Math.max(1, Math.round(height * ratio));
    }

    canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return file;
    }
    ctx.drawImage(decoded.source, 0, 0, targetW, targetH);

    // 遵循决策五：源图为 WebP 或检测到透明通道的 PNG/AVIF 优先输出 WebP，其余不透明图片（含 BMP / 不透明 AVIF）使用 JPEG 质量 0.85；
    // 浏览器不支持目标编码器时安全回退 JPEG（仅不透明）或透传原文件，确保不报错不丢图。
    const lowerMime = (file.type || '').toLowerCase();
    const isWebp = lowerMime === 'image/webp' || /\.webp$/i.test(file.name);
    const isPng = lowerMime === 'image/png' || /\.png$/i.test(file.name);
    const isAvif = lowerMime === 'image/avif' || /\.avif$/i.test(file.name);
    const needAlpha =
      isWebp || ((isPng || isAvif) && hasTransparentPixels(decoded.source, width, height));
    const preferredMime = needAlpha ? 'image/webp' : 'image/jpeg';

    let blob = await encodeCanvasBlob(canvas, preferredMime, OUTPUT_QUALITY);
    if ((!blob || blob.size === 0) && preferredMime !== 'image/jpeg' && !needAlpha) {
      blob = await encodeCanvasBlob(canvas, 'image/jpeg', OUTPUT_QUALITY);
    }

    if (!blob || blob.size === 0 || blob.size >= file.size) {
      return file;
    }

    const actualMime = blob.type || preferredMime;
    const nextName = renameWithExt(file.name, actualMime);
    return new File([blob], nextName, {
      type: actualMime,
      lastModified: file.lastModified || Date.now(),
    });
  } catch {
    return file;
  } finally {
    if (canvas) {
      // 主动释放离屏画布显存（包含异常路径）
      canvas.width = 0;
      canvas.height = 0;
    }
    decoded?.cleanup();
  }
}
