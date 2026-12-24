import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize2, RotateCw, ZoomIn, ZoomOut } from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist/types/src/display/api';
import { useWorkbench } from '@/store/workbench';

// 仅在按需加载本组件时绑定本地打包的 PDF.js Worker（离线可用）
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MIN_SCALE = 0.5;
const MAX_SCALE = 2.5;
const SCALE_STEP = 0.15;

/** 单页画布：进入视口才绘制，滑出后释放位图，避免长文档内存暴涨 */
function PdfPageCanvas(props: {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  rotation: number;
  visible: boolean;
  fallbackWidth: number;
  fallbackHeight: number;
  registerPageEl: (pageNumber: number, el: HTMLDivElement | null) => void;
}) {
  const { pdfDoc, pageNumber, scale, rotation, visible, fallbackWidth, fallbackHeight, registerPageEl } = props;
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [boxSize, setBoxSize] = useState<{ width: number; height: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!visible) {
      if (canvas) {
        canvas.width = 0;
        canvas.height = 0;
      }
      return;
    }
    let cancelled = false;
    let activeTask: RenderTask | null = null;
    void (async () => {
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;
        const viewport = page.getViewport({ scale, rotation });
        const cssW = Math.max(1, Math.floor(viewport.width));
        const cssH = Math.max(1, Math.floor(viewport.height));
        setBoxSize((prev) => (prev && prev.width === cssW && prev.height === cssH ? prev : { width: cssW, height: cssH }));
        const target = canvasRef.current;
        if (!target || cancelled) return;
        const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
        target.width = Math.max(1, Math.floor(viewport.width * dpr));
        target.height = Math.max(1, Math.floor(viewport.height * dpr));
        target.style.width = `${cssW}px`;
        target.style.height = `${cssH}px`;
        const transform = dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined;
        activeTask = page.render({ canvasContext: target.getContext('2d')!, viewport, transform });
        await activeTask.promise;
      } catch (err) {
        if (err instanceof Error && err.name === 'RenderingCancelledException') return;
      }
    })();
    return () => {
      cancelled = true;
      if (activeTask) {
        try {
          activeTask.cancel();
        } catch {
          // 已结束的渲染任务取消失败可忽略
        }
      }
    };
  }, [pdfDoc, pageNumber, scale, rotation, visible]);

  const width = boxSize ? boxSize.width : Math.max(1, Math.floor(fallbackWidth));
  const height = boxSize ? boxSize.height : Math.max(1, Math.floor(fallbackHeight));

  return (
    <div
      ref={(el) => registerPageEl(pageNumber, el)}
      data-pdf-page={pageNumber}
      style={{
        width,
        height,
        background: '#ffffff',
        boxShadow: '0 4px 18px rgba(15, 23, 42, 0.10), 0 0 0 1px var(--hairline-soft)',
        borderRadius: 6,
        overflow: 'hidden',
        flexShrink: 0,
      }}
    >
      <canvas ref={canvasRef} style={{ display: 'block' }} />
    </div>
  );
}

/**
 * 移动端 PDF 只读预览（基于 pdfjs-dist 4.x）：
 * - 通过 `readDocBlob` 读取二进制缓存（本地缓存优先，缺失时按基线 SHA 从 Gitee 拉取并入库）；
 * - 支持连续滚动翻页、页码跳转、缩放 / 适宽、顺时针旋转；页面窗口化渲染控制内存。
 */
export function DocPdfPreview(props: { relPath: string }) {
  const { relPath } = props;
  const readDocBlob = useWorkbench((s) => s.readDocBlob);

  const hostRef = useRef<HTMLDivElement | null>(null);
  const pageElsRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const observerRef = useRef<IntersectionObserver | null>(null);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [baseSize, setBaseSize] = useState({ width: 595, height: 842 });
  const [containerWidth, setContainerWidth] = useState(0);
  const [fitWidth, setFitWidth] = useState(true);
  const [manualScale, setManualScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1, 2]));

  // 滚动容器只会在 PDF 加载完成后才挂载：用回调 ref 同步到状态，等容器真正出现后再监听宽度
  // TODO 待重做：旧写法在挂载时 hostRef.current 为 null 直接 return，导致「适合宽度」永远按 100% 渲染、页面左右被裁切
  const [hostEl, setHostEl] = useState<HTMLDivElement | null>(null);
  const setHost = useCallback((el: HTMLDivElement | null) => {
    hostRef.current = el;
    setHostEl(el);
  }, []);

  // 容器宽度变化时重算「适宽」缩放
  useEffect(() => {
    if (!hostEl) return;
    const sync = () => setContainerWidth(hostEl.clientWidth);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(hostEl);
    return () => ro.disconnect();
  }, [hostEl]);

  // 读取并解析 PDF
  useEffect(() => {
    let cancelled = false;
    let loadingTask: ReturnType<typeof pdfjsLib.getDocument> | null = null;
    setLoading(true);
    setErrorMsg(null);
    setPdfDoc(null);
    setPageCount(0);
    setCurrentPage(1);
    setRotation(0);
    setFitWidth(true);
    setManualScale(1);
    setVisiblePages(new Set([1, 2]));
    if (hostRef.current) hostRef.current.scrollTop = 0;

    void (async () => {
      try {
        const { blob } = await readDocBlob(relPath);
        if (cancelled) return;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (cancelled) return;
        const base = import.meta.env.BASE_URL || '/';
        const cMapUrl = `${base.endsWith('/') ? base : `${base}/`}pdf-cmaps/`;
        loadingTask = pdfjsLib.getDocument({ data: bytes, cMapUrl, cMapPacked: true });
        const doc = await loadingTask.promise;
        if (cancelled) {
          void loadingTask.destroy().catch(() => {});
          return;
        }
        const firstPage = await doc.getPage(1);
        if (cancelled) {
          void loadingTask.destroy().catch(() => {});
          return;
        }
        const vp = firstPage.getViewport({ scale: 1 });
        setBaseSize({ width: vp.width, height: vp.height });
        setPageCount(doc.numPages);
        setPdfDoc(doc);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setErrorMsg(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
      if (loadingTask) void loadingTask.destroy().catch(() => {});
    };
  }, [relPath, readDocBlob]);

  // 视口交叉观察：只渲染可见附近页面
  useEffect(() => {
    const root = hostRef.current;
    if (!root || !pdfDoc || pageCount === 0) return;
    const io = new IntersectionObserver(
      (entries) => {
        setVisiblePages((prev) => {
          const next = new Set(prev);
          let changed = false;
          for (const entry of entries) {
            const raw = (entry.target as HTMLElement).dataset.pdfPage;
            const num = raw ? Number(raw) : 0;
            if (!num) continue;
            if (entry.isIntersecting) {
              if (!next.has(num)) {
                next.add(num);
                changed = true;
              }
            } else if (next.has(num)) {
              next.delete(num);
              changed = true;
            }
          }
          return changed ? next : prev;
        });
      },
      { root, rootMargin: '420px 0px', threshold: 0.01 },
    );
    observerRef.current = io;
    for (const el of pageElsRef.current.values()) io.observe(el);
    return () => {
      io.disconnect();
      observerRef.current = null;
    };
  }, [pdfDoc, pageCount]);

  const registerPageEl = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    const prev = pageElsRef.current.get(pageNumber);
    if (prev && prev !== el) observerRef.current?.unobserve(prev);
    if (el) {
      pageElsRef.current.set(pageNumber, el);
      observerRef.current?.observe(el);
    } else {
      pageElsRef.current.delete(pageNumber);
    }
  }, []);

  const isSideways = rotation % 180 !== 0;
  const rotatedBaseW = isSideways ? baseSize.height : baseSize.width;
  const rotatedBaseH = isSideways ? baseSize.width : baseSize.height;
  let effectiveScale = manualScale;
  if (fitWidth && containerWidth > 0 && rotatedBaseW > 0) {
    const availW = Math.max(200, containerWidth - 28);
    effectiveScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, availW / rotatedBaseW));
  }
  const zoomPercent = Math.round(effectiveScale * 100);

  const handleScroll = () => {
    const host = hostRef.current;
    if (!host || pageCount <= 1) return;
    const hostRect = host.getBoundingClientRect();
    const probeY = hostRect.top + hostRect.height * 0.35;
    let nearest = currentPage;
    let best = Infinity;
    for (const [num, el] of pageElsRef.current.entries()) {
      const r = el.getBoundingClientRect();
      const dist = Math.abs((r.top + r.bottom) / 2 - probeY);
      if (dist < best) {
        best = dist;
        nearest = num;
      }
    }
    if (nearest !== currentPage) setCurrentPage(nearest);
  };

  const scrollToPage = (target: number) => {
    if (pageCount === 0) return;
    const clamped = Math.max(1, Math.min(pageCount, target));
    setCurrentPage(clamped);
    const el = pageElsRef.current.get(clamped);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const stepZoom = (delta: number) => {
    const next = Math.max(MIN_SCALE, Math.min(MAX_SCALE, Number((effectiveScale + delta).toFixed(2))));
    setFitWidth(false);
    setManualScale(next);
  };

  const pageNumbers = useMemo(() => Array.from({ length: pageCount }, (_, i) => i + 1), [pageCount]);

  if (loading) {
    return (
      <div style={{ padding: '48px 0', textAlign: 'center', fontSize: 'calc(13px * var(--fs))', color: 'var(--text-3)' }}>
        正在加载 PDF 预览…
      </div>
    );
  }
  if (errorMsg) {
    return (
      <div
        style={{
          padding: '16px 14px',
          borderRadius: 12,
          background: 'var(--status-red-soft)',
          color: 'var(--status-red)',
          fontSize: 'calc(12.5px * var(--fs))',
          lineHeight: 1.7,
        }}
      >
        无法预览该 PDF：{errorMsg}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minHeight: 0 }}>
      {/* 控制条：翻页 / 缩放 / 适宽 / 旋转 */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          flexWrap: 'wrap',
          justifyContent: 'center',
          padding: '6px 8px',
          borderRadius: 12,
          background: 'var(--bg-subtle)',
        }}
      >
        <PdfCtrlButton
          label="上一页"
          disabled={pageCount <= 1 || currentPage <= 1}
          onClick={() => scrollToPage(currentPage - 1)}
        >
          <ChevronLeft size={16} strokeWidth={2} />
        </PdfCtrlButton>
        <span className="ap-din" style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--text-2)', minWidth: 52, textAlign: 'center' }}>
          {currentPage} / {pageCount || '-'}
        </span>
        <PdfCtrlButton
          label="下一页"
          disabled={pageCount <= 1 || currentPage >= pageCount}
          onClick={() => scrollToPage(currentPage + 1)}
        >
          <ChevronRight size={16} strokeWidth={2} />
        </PdfCtrlButton>
        <span style={{ width: 1, height: 16, background: 'var(--hairline)' }} />
        <PdfCtrlButton label="缩小" disabled={effectiveScale <= MIN_SCALE} onClick={() => stepZoom(-SCALE_STEP)}>
          <ZoomOut size={16} strokeWidth={2} />
        </PdfCtrlButton>
        <span className="ap-din" style={{ fontSize: 'calc(12px * var(--fs))', color: 'var(--text-2)', minWidth: 40, textAlign: 'center' }}>
          {zoomPercent}%
        </span>
        <PdfCtrlButton label="放大" disabled={effectiveScale >= MAX_SCALE} onClick={() => stepZoom(SCALE_STEP)}>
          <ZoomIn size={16} strokeWidth={2} />
        </PdfCtrlButton>
        <PdfCtrlButton
          label="适合宽度"
          active={fitWidth}
          onClick={() => setFitWidth(true)}
        >
          <Maximize2 size={15} strokeWidth={2} />
        </PdfCtrlButton>
        <PdfCtrlButton label="顺时针旋转" onClick={() => setRotation((prev) => (prev + 90) % 360)}>
          <RotateCw size={15} strokeWidth={2} />
        </PdfCtrlButton>
      </div>

      {/* 页面滚动区 */}
      <div
        ref={setHost}
        className="m-scroll"
        onScroll={handleScroll}
        style={{ flex: 1, minHeight: 0, overflow: 'auto', paddingBottom: 8, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}
      >
        {pdfDoc &&
          pageNumbers.map((num) => (
            <PdfPageCanvas
              key={`${relPath}:${num}`}
              pdfDoc={pdfDoc}
              pageNumber={num}
              scale={effectiveScale}
              rotation={rotation}
              visible={visiblePages.has(num)}
              fallbackWidth={rotatedBaseW * effectiveScale}
              fallbackHeight={rotatedBaseH * effectiveScale}
              registerPageEl={registerPageEl}
            />
          ))}
      </div>
    </div>
  );
}

/** PDF 控制条按钮 */
function PdfCtrlButton(props: {
  label: string;
  disabled?: boolean;
  active?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={props.label}
      title={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
      style={{
        width: 30,
        height: 30,
        borderRadius: 8,
        border: 0,
        display: 'grid',
        placeItems: 'center',
        background: props.active ? 'var(--accent-soft)' : 'transparent',
        color: props.active ? 'var(--accent)' : 'var(--text-2)',
        cursor: props.disabled ? 'default' : 'pointer',
        opacity: props.disabled ? 0.4 : 1,
        padding: 0,
        flexShrink: 0,
      }}
    >
      {props.children}
    </button>
  );
}
