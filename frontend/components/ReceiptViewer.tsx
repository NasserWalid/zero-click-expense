"use client";

import { SyntheticEvent, useMemo, useState } from "react";

import { resolveReceiptUrl } from "@/lib/api";

interface ReceiptViewerProps {
  receiptUrl: string | null;
  mimeType: string | null;
  fileName: string | null;
  fileSha256: string | null;
}

const MAX_BASE_WIDTH = 460;
const MAX_BASE_HEIGHT = 520;

export function ReceiptViewer({
  receiptUrl,
  mimeType,
  fileName,
  fileSha256,
}: ReceiptViewerProps) {
  const [zoom, setZoom] = useState<number>(100);
  const [rotation, setRotation] = useState<number>(0);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);

  const resolvedUrl = resolveReceiptUrl(receiptUrl);
  const isPdf =
    mimeType === "application/pdf" ||
    Boolean(resolvedUrl && resolvedUrl.toLowerCase().endsWith(".pdf"));

  const zoomIn = () => setZoom((z) => Math.min(250, z + 25));
  const zoomOut = () => setZoom((z) => Math.max(50, z - 25));
  const rotate = () => setRotation((r) => (r + 90) % 360);
  const reset = () => {
    setZoom(100);
    setRotation(0);
  };

  const handleImageLoad = (e: SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    if (img.naturalWidth > 0 && img.naturalHeight > 0) {
      setNaturalSize({ width: img.naturalWidth, height: img.naturalHeight });
    }
  };

  const imageLayout = useMemo(() => {
    if (!naturalSize) return null;
    const fitRatio = Math.min(
      MAX_BASE_WIDTH / naturalSize.width,
      MAX_BASE_HEIGHT / naturalSize.height,
      1
    );
    const baseWidth = Math.round(naturalSize.width * fitRatio);
    const baseHeight = Math.round(naturalSize.height * fitRatio);
    const scale = zoom / 100;
    const isQuarterTurn = rotation % 180 !== 0;
    const scaledWidth = Math.round(baseWidth * scale);
    const scaledHeight = Math.round(baseHeight * scale);
    return {
      baseWidth,
      baseHeight,
      scale,
      boxWidth: isQuarterTurn ? scaledHeight : scaledWidth,
      boxHeight: isQuarterTurn ? scaledWidth : scaledHeight,
    };
  }, [naturalSize, zoom, rotation]);

  return (
    <div className="flex h-full min-h-[380px] flex-col overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-slate-800">
            {fileName || "Document Viewer"}
          </p>
          <p className="truncate font-mono text-[11px] text-slate-500">
            {mimeType || (resolvedUrl ? "Stored document" : "No file attached")}
          </p>
        </div>

        <div className="flex items-center gap-1">
          {!isPdf && resolvedUrl && (
            <>
              <button
                type="button"
                onClick={zoomOut}
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                title="Zoom out"
              >
                -
              </button>
              <span className="w-11 text-center font-mono text-[11px] tabular-nums text-slate-600">
                {zoom}%
              </span>
              <button
                type="button"
                onClick={zoomIn}
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                title="Zoom in"
              >
                +
              </button>
              <button
                type="button"
                onClick={rotate}
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                title="Rotate 90 degrees"
              >
                Rotate
              </button>
              <button
                type="button"
                onClick={reset}
                className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                Reset
              </button>
            </>
          )}
          {resolvedUrl && (
            <a
              href={resolvedUrl}
              target="_blank"
              rel="noreferrer"
              className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Open
            </a>
          )}
        </div>
      </div>

      <div className="relative flex flex-1 overflow-auto bg-slate-100/80 p-4">
        {!resolvedUrl ? (
          <div className="m-auto max-w-xs text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-md border border-slate-200 bg-white text-slate-400">
              <svg
                className="h-5 w-5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden="true"
              >
                <path d="M7 3h7l5 5v13H7z" strokeLinejoin="round" />
                <path d="M14 3v5h5M10 13h6M10 17h4" strokeLinecap="round" />
              </svg>
            </div>
            <p className="mt-3 text-sm font-medium text-slate-800">No source file attached</p>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Seeded or manual entries have no stored scan. Upload a JPEG, PNG, WebP, or PDF receipt
              above to inspect it side-by-side.
            </p>
          </div>
        ) : isPdf ? (
          <>
            {/* Mobile (< md): clean institutional PDF preview card instead of cropped iframe */}
            <div className="m-auto w-full max-w-sm rounded-lg border border-slate-200 bg-white p-5 text-center shadow-sm md:hidden">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-md border border-slate-200 bg-slate-50 font-mono text-xs font-bold text-slate-700">
                PDF
              </div>
              <p className="mt-3 break-words text-sm font-semibold text-slate-900">
                {fileName || "Stored PDF Receipt"}
              </p>
              <p className="mt-1 font-mono text-[11px] text-slate-500">
                {mimeType || "application/pdf"}
              </p>
              {fileSha256 && (
                <p className="mt-2 rounded border border-slate-100 bg-slate-50 px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
                  SHA-256: {fileSha256.slice(0, 20)}…
                </p>
              )}
              <a
                href={resolvedUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-md bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Open PDF Document
              </a>
            </div>

            {/* Desktop (>= md): full-frame inline PDF preview */}
            <iframe
              src={resolvedUrl}
              title={fileName || "Receipt PDF preview"}
              className="hidden h-full min-h-[460px] w-full rounded border border-slate-200 bg-white md:block"
            />
          </>
        ) : zoom === 100 && rotation === 0 ? (
          <div className="m-auto flex w-full items-center justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolvedUrl}
              alt={fileName || "Uploaded receipt preview"}
              onLoad={handleImageLoad}
              className="max-h-[540px] max-w-full rounded border border-slate-200 bg-white object-contain shadow-sm"
            />
          </div>
        ) : (
          <div
            className="relative m-auto shrink-0"
            style={
              imageLayout
                ? {
                    width: `${imageLayout.boxWidth}px`,
                    height: `${imageLayout.boxHeight}px`,
                  }
                : undefined
            }
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={resolvedUrl}
              alt={fileName || "Uploaded receipt preview"}
              onLoad={handleImageLoad}
              style={
                imageLayout
                  ? {
                      position: "absolute",
                      top: "50%",
                      left: "50%",
                      width: `${imageLayout.baseWidth}px`,
                      height: `${imageLayout.baseHeight}px`,
                      maxWidth: "none",
                      transform: `translate(-50%, -50%) scale(${imageLayout.scale}) rotate(${rotation}deg)`,
                      transformOrigin: "center center",
                    }
                  : {
                      transform: `scale(${zoom / 100}) rotate(${rotation}deg)`,
                      transformOrigin: "center center",
                    }
              }
              className="rounded border border-slate-200 bg-white object-contain shadow-sm transition-transform duration-150"
            />
          </div>
        )}
      </div>

      {fileSha256 && (
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-[11px] text-slate-500">
          <span>SHA-256</span>
          <span className="truncate pl-3">{fileSha256.slice(0, 24)}…</span>
        </div>
      )}
    </div>
  );
}
