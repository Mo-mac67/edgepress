"use client";

import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { DEVICE_WIDTH, type Device } from "@edgepress/core/block-style";

const t = (s: string) => s; // marks interface text for the admin catalog

export type CanvasMessage = { type: string; blockId?: string | null; field?: string; locale?: string; value?: string; op?: string; parentId?: string; column?: number; key?: string; y?: number; target?: unknown };
export type CanvasHandle = { refresh: () => void; post: (msg: Record<string, unknown>) => void };

/**
 * The page as visitors will see it, at the chosen device width (scaled to fit). Two frames take turns: a
 * refresh loads the hidden one and swaps when it is ready, at the same scroll position and selection, so the
 * canvas never flashes or jumps. Messages are accepted only from the visible frame of this origin.
 */
export const Canvas = forwardRef<CanvasHandle, {
  src: string;
  device: Device;
  onMessage: (m: CanvasMessage) => void;
  onReady?: () => void;
  mockup?: string | null;
  title: string;
  /** A line shown above the canvas (e.g. that the drafted design is shown). */
  note?: string;
}>(function Canvas({ src, device, onMessage, onReady, mockup, title, note }, ref) {
  const wrap = useRef<HTMLDivElement>(null);
  const f0 = useRef<HTMLIFrameElement>(null);
  const f1 = useRef<HTMLIFrameElement>(null);
  const frames = useMemo(() => [f0, f1], []);
  const [active, setActive] = useState(0);
  const [srcs, setSrcs] = useState<[string, string]>(["", ""]);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [mockupMode, setMockupMode] = useState<"off" | "side" | "overlay">(mockup ? "side" : "off");
  const [opacity, setOpacity] = useState(0.5);
  const scrollY = useRef(0);
  const pending = useRef<number | null>(null);
  const nonce = useRef(0);
  const activeRef = useRef(0);
  activeRef.current = active;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const post = useCallback((msg: Record<string, unknown>, which = activeRef.current) => {
    frames[which].current?.contentWindow?.postMessage({ source: "edgepress", ...msg }, window.location.origin);
  }, [frames]);

  const refresh = useCallback(() => {
    const next = 1 - activeRef.current;
    nonce.current += 1;
    pending.current = next;
    setSrcs((s) => {
      const copy: [string, string] = [s[0], s[1]];
      copy[next] = `${src}${src.includes("?") ? "&" : "?"}n=${nonce.current}`;
      return copy;
    });
  }, [src]);

  // A new page, language or design: reload the visible frame directly.
  useEffect(() => {
    nonce.current += 1;
    pending.current = null;
    setSrcs((s) => {
      const copy: [string, string] = [s[0], s[1]];
      copy[activeRef.current] = `${src}${src.includes("?") ? "&" : "?"}n=${nonce.current}`;
      return copy;
    });
  }, [src]);

  useImperativeHandle(ref, () => ({ refresh, post: (m) => post(m) }), [refresh, post]);

  useEffect(() => {
    const onMsg = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      const m = e.data as CanvasMessage & { source?: string };
      if (m?.source !== "edgepress") return;
      const from = frames.findIndex((f) => f.current?.contentWindow === e.source);
      if (from < 0) return;
      if (m.type === "ep-ready" && from === pending.current) {
        // The refreshed frame is ready: same scroll, then show it.
        post({ type: "ep-scroll-to", y: scrollY.current }, from);
        post({ type: "ep-zoom", scale: scaleRef.current }, from);
        pending.current = null;
        requestAnimationFrame(() => { setActive(from); onReady?.(); });
        return;
      }
      if (from !== activeRef.current) return;
      if (m.type === "ep-scroll" && typeof m.y === "number") { scrollY.current = m.y; return; }
      if (m.type === "ep-ready") { post({ type: "ep-zoom", scale: scaleRef.current }); onReady?.(); return; }
      onMessage(m);
    };
    window.addEventListener("message", onMsg);
    return () => window.removeEventListener("message", onMsg);
  }, [frames, onMessage, onReady, post]);

  const deviceW = DEVICE_WIDTH[device];
  const side = !!mockup && mockupMode === "side";
  const avail = Math.max(200, (side ? size.w / 2 : size.w) - 32);
  const scale = Math.min(1, avail / deviceW);
  const frameH = Math.max(300, (size.h - 24) / scale);
  const scaleRef = useRef(scale);
  useEffect(() => { scaleRef.current = scale; post({ type: "ep-zoom", scale }); }, [scale, post]);

  return (
    <div className="ed-canvas-wrap" ref={wrap}>
      {(mockup || note) && (
        <div className="ed-mockup-bar" role="group" aria-label="Mockup">
          {mockup && <>
            <span>Mockup</span>
            {(["off", "side", "overlay"] as const).map((m) => (
              <button key={m} type="button" aria-pressed={mockupMode === m} onClick={() => setMockupMode(m)}>{m === "off" ? t("Hide") : m === "side" ? t("Side by side") : t("Overlay")}</button>
            ))}
            {mockupMode === "overlay" && <input type="range" min={0.1} max={0.9} step={0.05} value={opacity} onChange={(e) => setOpacity(Number(e.target.value))} aria-label="Mockup opacity" />}
          </>}
          {note && <span style={{ marginInlineStart: "auto", fontWeight: 500 }}>{note}</span>}
        </div>
      )}
      <div className="ed-canvas-stage" style={{ gridTemplateColumns: side ? "1fr 1fr" : "1fr" }}>
        <div className="ed-device" style={{ width: deviceW * scale, height: frameH * scale }}>
          {[0, 1].map((i) => (
            <iframe
              key={i}
              ref={frames[i]}
              src={srcs[i] || undefined}
              title={i === active ? title : `${title} (loading)`}
              aria-hidden={i !== active}
              tabIndex={i === active ? 0 : -1}
              className="ed-frame"
              style={{ width: deviceW, height: frameH, transform: `scale(${scale})`, visibility: i === active ? "visible" : "hidden" }}
            />
          ))}
          {mockup && mockupMode === "overlay" && (
            // eslint-disable-next-line @next/next/no-img-element -- the uploaded mockup, shown as is
            <img src={mockup} alt="" className="ed-mockup-overlay" style={{ opacity, width: deviceW * scale }} />
          )}
        </div>
        {side && (
          <div className="ed-mockup-side" style={{ height: frameH * scale }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- the uploaded mockup, shown as is */}
            <img src={mockup!} alt="Mockup this page was built from" style={{ width: Math.min(deviceW * scale, avail) }} />
          </div>
        )}
      </div>
      <p className="ed-canvas-scale" aria-live="polite">{deviceW}px · {Math.round(scale * 100)}%</p>
    </div>
  );
});
