import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compressImageBeforeUpload,
  inferImageExt,
  inferImageMime,
  isEligibleStaticImage,
} from '../imageCompress';

function makeFile(name: string, type: string, sizeBytes: number): File {
  const buf = new Uint8Array(sizeBytes);
  return new File([buf], name, { type, lastModified: 1700000000000 });
}

interface MockCanvasOptions {
  /** alpha 通道探测值（< 250 视为含透明通道） */
  alpha?: number;
  /** toBlob 回调返回的 Blob，返回 null 模拟浏览器不支持该编码器 */
  onToBlob: (mime: string, quality?: number) => Blob | null;
}

function mockDomImagePipeline(opts: MockCanvasOptions) {
  const close = vi.fn();
  const createImageBitmapMock = vi.fn().mockResolvedValue({
    width: 2400,
    height: 1600,
    close,
  });
  vi.stubGlobal('createImageBitmap', createImageBitmapMock);

  const toBlobCalls: Array<{ mime: string; quality?: number }> = [];
  const createElementMock = vi.fn(() => {
    const canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ({
        drawImage: vi.fn(),
        getImageData: vi.fn(() => ({
          data: new Uint8ClampedArray([255, 255, 255, opts.alpha ?? 255]),
        })),
      })),
      toBlob: vi.fn((cb: (b: Blob | null) => void, mime = 'image/png', quality?: number) => {
        toBlobCalls.push({ mime, quality });
        cb(opts.onToBlob(mime, quality));
      }),
    };
    return canvas;
  });

  vi.stubGlobal('document', { createElement: createElementMock });
  return { close, createImageBitmapMock, toBlobCalls };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('domain/imageCompress 格式识别与 MIME/扩展名推断', () => {
  it('inferImageMime 正确识别 .bmp / .avif 与常见位图格式', () => {
    expect(inferImageMime('shot.bmp')).toBe('image/bmp');
    expect(inferImageMime('SHOT.BMP', '')).toBe('image/bmp');
    expect(inferImageMime('photo.avif')).toBe('image/avif');
    expect(inferImageMime('photo.AVIF', '')).toBe('image/avif');
    expect(inferImageMime('pic', 'image/bmp')).toBe('image/bmp');
    expect(inferImageMime('pic', 'image/avif')).toBe('image/avif');
    expect(inferImageMime('pic.jpg', 'image/jpg')).toBe('image/jpeg');
    expect(inferImageMime('unknown.bin')).toBe('');
  });

  it('inferImageExt 支持按扩展名与 MIME 回退推断 bmp / avif', () => {
    expect(inferImageExt('capture.bmp', 'image/bmp')).toBe('bmp');
    expect(inferImageExt('capture.avif', 'image/avif')).toBe('avif');
    expect(inferImageExt('capture.JPEG', '')).toBe('jpg');
    expect(inferImageExt('clipboard-image', 'image/bmp')).toBe('bmp');
    expect(inferImageExt('clipboard-image', 'image/avif')).toBe('avif');
    expect(inferImageExt('no-ext', '')).toBe('png');
  });

  it('isEligibleStaticImage 支持 bmp / avif（含空 MIME），跳过 gif/svg/heic/heif', () => {
    expect(isEligibleStaticImage(makeFile('a.bmp', 'image/bmp', 1024))).toBe(true);
    expect(isEligibleStaticImage(makeFile('a.bmp', '', 1024))).toBe(true);
    expect(isEligibleStaticImage(makeFile('b.avif', 'image/avif', 1024))).toBe(true);
    expect(isEligibleStaticImage(makeFile('b.avif', '', 1024))).toBe(true);

    expect(isEligibleStaticImage(makeFile('c.gif', 'image/gif', 1024))).toBe(false);
    expect(isEligibleStaticImage(makeFile('d.svg', 'image/svg+xml', 1024))).toBe(false);
    expect(isEligibleStaticImage(makeFile('e.heic', 'image/heic', 1024))).toBe(false);
    expect(isEligibleStaticImage(makeFile('f.heif', '', 1024))).toBe(false);
  });
});

describe('domain/imageCompress bmp / avif 压缩与安全回退', () => {
  it('小于等于 500KB 的 .bmp / .avif 原样透传', async () => {
    const bmp = makeFile('small.bmp', 'image/bmp', 120 * 1024);
    const avif = makeFile('small.avif', 'image/avif', 120 * 1024);
    expect(await compressImageBeforeUpload(bmp)).toBe(bmp);
    expect(await compressImageBeforeUpload(avif)).toBe(avif);
  });

  it('大体积 .bmp 经 Canvas 压缩为更小的 JPEG（.jpg）', async () => {
    const { toBlobCalls, close } = mockDomImagePipeline({
      onToBlob: (mime) => new Blob([new Uint8Array(80 * 1024)], { type: mime }),
    });
    const bmp = makeFile('screen.bmp', 'image/bmp', 800 * 1024);

    const out = await compressImageBeforeUpload(bmp);

    expect(toBlobCalls.map((c) => c.mime)).toEqual(['image/jpeg']);
    expect(out).not.toBe(bmp);
    expect(out.name).toBe('screen.jpg');
    expect(out.type).toBe('image/jpeg');
    expect(out.size).toBe(80 * 1024);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('含透明通道的大体积 .avif 优先输出 WebP，体积减小时采用 .webp', async () => {
    const { toBlobCalls } = mockDomImagePipeline({
      alpha: 120,
      onToBlob: (mime) => new Blob([new Uint8Array(100 * 1024)], { type: mime }),
    });
    const avif = makeFile('sticker.avif', 'image/avif', 700 * 1024);

    const out = await compressImageBeforeUpload(avif);

    expect(toBlobCalls.map((c) => c.mime)).toEqual(['image/webp']);
    expect(out.name).toBe('sticker.webp');
    expect(out.type).toBe('image/webp');
    expect(out.size).toBe(100 * 1024);
  });

  it('浏览器不支持 AVIF 解码时安全回退原文件，不报错不丢图', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('Unsupported AVIF')));
    vi.stubGlobal('document', { createElement: vi.fn() });
    const avif = makeFile('photo.avif', 'image/avif', 650 * 1024);

    const out = await compressImageBeforeUpload(avif);

    expect(out).toBe(avif);
  });

  it('编码器返回 null 或输出体积未减小时，.avif / .bmp 安全回退原文件', async () => {
    mockDomImagePipeline({
      alpha: 100,
      onToBlob: () => null,
    });
    const avif = makeFile('alpha.avif', 'image/avif', 650 * 1024);
    expect(await compressImageBeforeUpload(avif)).toBe(avif);

    mockDomImagePipeline({
      onToBlob: (mime) => new Blob([new Uint8Array(900 * 1024)], { type: mime }),
    });
    const bmp = makeFile('raw.bmp', 'image/bmp', 650 * 1024);
    expect(await compressImageBeforeUpload(bmp)).toBe(bmp);
  });
});
