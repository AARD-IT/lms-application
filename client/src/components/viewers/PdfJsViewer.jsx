import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import WatermarkOverlay from './WatermarkOverlay.jsx';

pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

function PdfPageCanvas({ pdfDoc, pageNumber, scale, watermarkEmail, watermarkName }) {
  const canvasRef = useRef(null);
  const [rendering, setRendering] = useState(true);

  useEffect(() => {
    let cancelled = false;
    let renderTask = null;

    async function renderPage() {
      if (!pdfDoc || !canvasRef.current) return;
      setRendering(true);
      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        const ctx = canvas.getContext('2d');

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderTask = page.render({ canvasContext: ctx, viewport });
        await renderTask.promise;
        if (!cancelled) setRendering(false);
      } catch (err) {
        if (err?.name !== 'RenderingCancelledException' && !cancelled) {
          setRendering(false);
        }
      }
    }

    renderPage();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        /* ignore cancellation */
      }
    };
  }, [pdfDoc, pageNumber, scale]);

  return (
    <div
      className="relative mx-auto overflow-hidden rounded-xl border border-ink-200 bg-white shadow-md select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {rendering && (
        <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center bg-white/70">
          <Loader2 className="h-6 w-6 animate-spin text-primary-600" />
        </div>
      )}
      <canvas
        ref={canvasRef}
        className="block max-w-full"
        aria-label={`Page ${pageNumber}`}
        draggable={false}
      />
      <WatermarkOverlay email={watermarkEmail} name={watermarkName} dense />
    </div>
  );
}

/**
 * View-only PDF.js canvas viewer (also displays server-converted DOC/DOCX/PPT/PPTX PDFs).
 * Has NO download button, NO print button, NO native PDF toolbar, and overlays a
 * diagonal watermark with the signed-in student's email on every page.
 */
export default function PdfJsViewer({ pdfBlob, title = 'Document', watermarkEmail = '', watermarkName = '' }) {
  const [pdfDoc, setPdfDoc] = useState(null);
  const [numPages, setNumPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [scale, setScale] = useState(1.25);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    let loadingTask = null;
    let loadedDoc = null;

    setLoading(true);
    setError('');
    setPdfDoc(null);
    setNumPages(0);
    setCurrentPage(1);

    async function loadPdf() {
      try {
        const buffer = pdfBlob instanceof Blob ? await pdfBlob.arrayBuffer() : pdfBlob;
        if (!buffer || buffer.byteLength === 0) {
          throw new Error('The document appears to be empty.');
        }

        loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(buffer),
          disableAutoFetch: false,
          disableStream: false,
          isEvalSupported: false,
        });
        loadedDoc = await loadingTask.promise;
        if (cancelled) {
          loadedDoc.destroy();
          return;
        }
        setPdfDoc(loadedDoc);
        setNumPages(loadedDoc.numPages || 1);
        setLoading(false);
      } catch (err) {
        if (!cancelled) {
          setError(err?.message || 'Unable to render this PDF document.');
          setLoading(false);
        }
      }
    }

    if (pdfBlob) {
      loadPdf();
    }

    return () => {
      cancelled = true;
      try {
        loadingTask?.destroy();
      } catch {
        /* ignore */
      }
      try {
        loadedDoc?.destroy();
      } catch {
        /* ignore */
      }
    };
  }, [pdfBlob]);

  if (loading) {
    return (
      <div className="flex min-h-[540px] flex-1 flex-col items-center justify-center rounded-2xl border border-ink-200 bg-white">
        <Loader2 className="h-7 w-7 animate-spin text-primary-600" />
        <p className="mt-3 text-xs font-medium text-ink-600">Rendering document with PDF.js…</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-[360px] flex-1 flex-col items-center justify-center rounded-2xl border border-rose-200 bg-white p-8 text-center">
        <AlertCircle className="h-8 w-8 text-rose-500" />
        <h3 className="mt-3 text-sm font-bold text-ink-900">Unable to Render Document</h3>
        <p className="mt-1.5 max-w-md text-xs text-ink-600">{error}</p>
      </div>
    );
  }

  const pageNumbers = Array.from({ length: numPages }, (_, i) => i + 1);
  // Keep vertical scroll for <= 20 pages; paginate for larger documents so rendering stays fast
  const useSinglePageMode = numPages > 20;
  const visiblePages = useSinglePageMode ? [currentPage] : pageNumbers;

  return (
    <div
      className="flex flex-1 flex-col overflow-hidden rounded-2xl border border-ink-200 bg-ink-100/80 shadow-xs select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* View-only Toolbar (zero download or print actions) */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink-200 bg-white px-4 py-2.5 text-xs">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate font-semibold text-ink-900">{title}</span>
          <span className="rounded bg-ink-100 px-1.5 py-0.5 text-[10px] font-semibold text-ink-600">
            {numPages} {numPages === 1 ? 'page' : 'pages'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {useSinglePageMode && (
            <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-ink-50 px-1 py-0.5">
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="rounded p-1 text-ink-700 hover:bg-white disabled:opacity-40"
                aria-label="Previous page"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span className="px-2 font-mono text-[11px] font-semibold text-ink-800 tabular-nums">
                {currentPage} / {numPages}
              </span>
              <button
                type="button"
                disabled={currentPage >= numPages}
                onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
                className="rounded p-1 text-ink-700 hover:bg-white disabled:opacity-40"
                aria-label="Next page"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-ink-50 px-1 py-0.5">
            <button
              type="button"
              onClick={() => setScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))))}
              className="rounded p-1 text-ink-700 hover:bg-white"
              aria-label="Zoom out"
              title="Zoom out"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <span className="min-w-[3rem] text-center font-mono text-[11px] font-semibold text-ink-800 tabular-nums">
              {Math.round(scale * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setScale((s) => Math.min(2.4, Number((s + 0.15).toFixed(2))))}
              className="rounded p-1 text-ink-700 hover:bg-white"
              aria-label="Zoom in"
              title="Zoom in"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Rendered PDF Pages */}
      <div className="max-h-[calc(100vh-13rem)] min-h-[540px] flex-1 space-y-5 overflow-auto p-4 sm:p-6">
        {visiblePages.map((pageNum) => (
          <PdfPageCanvas
            key={`${pageNum}-${scale}`}
            pdfDoc={pdfDoc}
            pageNumber={pageNum}
            scale={scale}
            watermarkEmail={watermarkEmail}
            watermarkName={watermarkName}
          />
        ))}
      </div>
    </div>
  );
}
