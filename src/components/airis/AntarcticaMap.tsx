import { useEffect, useRef } from "react";
import coast from "@/const/content/antarctica.json";
import type { AirisLive } from "./useAirisLive";

// Natural Earth 1:50m land and Antarctic ice shelves (public domain), pre-projected to a south polar
// stereographic grid in km (true scale at 71°S) by the same formula as proj() below.
const COAST = coast as { land: number[][]; shelf: number[][] };

const D2R = Math.PI / 180;
const MCMURDO: [number, number] = [-77.846, 166.676];
const POLE: [number, number] = [-90, 0];
/** Distance from the pole to the edge of the map, in km. */
const RADIUS_KM = 3300;

function proj(lat: number, lon: number): [number, number] {
  const k = 1 + Math.sin(71 * D2R);
  const r = 6371 * k * Math.tan(((90 + lat) * D2R) / 2);
  return [r * Math.sin(lon * D2R), r * Math.cos(lon * D2R)];
}

function themeColor(el: HTMLElement, name: string, fallback: string) {
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  return v || fallback;
}

/**
 * The continent with the Ross Sea at the top (McMurdo, where the balloon launches, sits up there),
 * the balloon's track in the site's red, and a ring on where it is now.
 */
export default function AntarcticaMap(props: { data: AirisLive | null; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const dataRef = useRef(props.data);
  dataRef.current = props.data;

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    let raf = 0;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const draw = () => {
      const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
      if (!W || !H) return;
      if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
      const c = cv.getContext("2d");
      if (!c) return;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W, H);

      const fg = themeColor(cv, "--foreground", "#fafafa");
      const red = themeColor(cv, "--accent-red", "#d1352a");
      const landFill = themeColor(cv, "--bg-highlight", "#2a2f37");
      const shelfFill = themeColor(cv, "--bg", "#1b1f26");
      const markerFill = themeColor(cv, "--background", "#111");
      const S = Math.min(W, H) / 2 / RADIUS_KM, cx = W / 2, cy = H / 2;
      // Ross Sea up: rotate the usual Greenwich-up map by 180°.
      const P = (x: number, y: number): [number, number] => [cx - x * S, cy + y * S];
      const PL = (lat: number, lon: number) => { const [x, y] = proj(lat, lon); return P(x, y); };

      c.save();
      c.globalAlpha = 1;
      // graticule
      c.strokeStyle = fg; c.globalAlpha = 0.08; c.lineWidth = 1;
      for (const lat of [-80, -70, -60]) {
        c.beginPath();
        for (let lon = -180; lon <= 180; lon += 3) { const q = PL(lat, lon); lon === -180 ? c.moveTo(...q) : c.lineTo(...q); }
        c.stroke();
      }
      for (let lon = -180; lon < 180; lon += 30) { c.beginPath(); c.moveTo(...PL(-89.5, lon)); c.lineTo(...PL(-56, lon)); c.stroke(); }
      c.globalAlpha = 0.5; c.fillStyle = fg; c.font = '10px "IBM Plex Mono", monospace'; c.textAlign = "center";
      for (const lat of [-80, -70, -60]) { const q = PL(lat, 135); c.fillText(`${Math.abs(lat)}°S`, q[0], q[1] - 4); }

      // ice shelves, then land
      const ring = (arr: number[]) => {
        c.beginPath();
        for (let i = 0; i < arr.length; i += 2) { const q = P(arr[i], arr[i + 1]); i ? c.lineTo(...q) : c.moveTo(...q); }
        c.closePath();
      };
      c.globalAlpha = 1;
      for (const r of COAST.shelf) { ring(r); c.fillStyle = shelfFill; c.fill(); }
      for (const r of COAST.land) {
        ring(r); c.fillStyle = landFill; c.fill();
        c.strokeStyle = fg; c.globalAlpha = 0.25; c.stroke(); c.globalAlpha = 1;
      }

      // places
      const place = (p: [number, number], label: string) => {
        const q = PL(p[0], p[1]);
        c.fillStyle = fg; c.globalAlpha = 0.85; c.beginPath(); c.arc(q[0], q[1], 2.5, 0, 7); c.fill();
        c.globalAlpha = 0.9; c.font = '11px "IBM Plex Mono", monospace'; c.textAlign = "left";
        c.fillText(label, q[0] + 7, q[1] + 4); c.globalAlpha = 1;
      };
      place(POLE, "South Pole");
      place(MCMURDO, "McMurdo");

      // track + balloon
      const d = dataRef.current;
      const pts = (d?.track ?? []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[0] < -50);
      const a = d?.adapt;
      const here = a && Number.isFinite(a.lat) && a.lat < -50 ? PL(a.lat, a.lon) : null;
      if (pts.length > 1) {
        c.strokeStyle = red; c.lineWidth = 2; c.lineJoin = "round"; c.lineCap = "round";
        c.beginPath(); pts.forEach((p, i) => { const q = PL(p[0], p[1]); i ? c.lineTo(...q) : c.moveTo(...q); });
        if (here) c.lineTo(...here);
        c.stroke();
      }
      if (here) {
        if (!reduceMotion) {
          const ph = (performance.now() / 2000) % 1;
          c.strokeStyle = red; c.globalAlpha = 1 - ph; c.lineWidth = 2;
          c.beginPath(); c.arc(here[0], here[1], 6 + ph * 16, 0, 7); c.stroke(); c.globalAlpha = 1;
        }
        c.fillStyle = markerFill; c.strokeStyle = red; c.lineWidth = 3;
        c.beginPath(); c.arc(here[0], here[1], 5, 0, 7); c.fill(); c.stroke();
        c.fillStyle = fg; c.font = '600 12px "IBM Plex Mono", monospace'; c.textAlign = "left";
        c.fillText("ADAPT", here[0] + 10, here[1] - 8);
      }
      c.restore();
    };

    // Redraw on resize and new data; animate the position pulse only while the map is on screen.
    let visible = false;
    const loop = () => { draw(); if (visible && !reduceMotion) raf = requestAnimationFrame(loop); };
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      cancelAnimationFrame(raf);
      if (visible) loop();
    });
    io.observe(cv);
    const ro = new ResizeObserver(() => draw());
    ro.observe(cv);
    const id = setInterval(() => { if (!visible || reduceMotion) draw(); }, 3000);
    return () => { cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); clearInterval(id); };
  }, []);

  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={props.label}
      className="absolute inset-0 w-full h-full"
    />
  );
}
