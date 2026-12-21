import { useEffect, useRef, useState } from "react";

/**
 * The AIRIS ground server. It relays the gondola's telemetry, camera and 3D view.
 * VITE_AIRIS_BASE overrides it for local development against a proxy.
 */
export const AIRIS_BASE: string =
  (import.meta.env.VITE_AIRIS_BASE as string | undefined) ??
  "https://airis.oliveryeamanengineer.com";

export type AirisState = "SAFE" | "IDLE" | "SLEWING" | "OBSERVING" | "OFFLINE";

export type AirisLive = {
  ts: number;
  state: AirisState;
  detail: string;
  last_data_ts: number | null;
  pointing: { elev: number; az: number; calibrated: boolean } | null;
  jetson_c: number | null;
  jetson_ts: number | null;
  camera_c: number | null;
  camera_ts: number | null;
  camera_limit_c: number;
  images_taken?: number;
  images_since?: number;
  adapt: {
    lat: number;
    lon: number;
    alt_ft: number;
    speed_kt: number | null;
    heading_deg: number | null;
    fix_ts: number | null;
  } | null;
  /** [lat, lon, unix seconds], oldest first. */
  track: [number, number, number][];
  camera: { stream: string; frame: string; frame_ts?: number | null };
};

const POLL_MS = 3000;

/**
 * Polls the public feed. `data` keeps the last good answer when a poll fails, and
 * `reachable` says whether the most recent poll got through.
 */
export function useAirisLive() {
  const [data, setData] = useState<AirisLive | null>(null);
  const [reachable, setReachable] = useState(true);
  // Server clock minus ours, so "12 s ago" is right even when the visitor's clock is off.
  const skew = useRef(0);

  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const poll = async () => {
      try {
        const r = await fetch(`${AIRIS_BASE}/api/public`, { cache: "no-store" });
        if (!r.ok) throw new Error(String(r.status));
        const j = (await r.json()) as AirisLive;
        if (!alive) return;
        skew.current = j.ts - Date.now() / 1000;
        setData(j);
        setReachable(true);
      } catch {
        if (alive) setReachable(false);
      }
      // Hidden tabs stop polling; coming back polls at once.
      if (alive && !document.hidden) timer = setTimeout(poll, POLL_MS);
    };
    const onVisible = () => {
      if (document.hidden) return;
      clearTimeout(timer);
      poll();
    };
    document.addEventListener("visibilitychange", onVisible);
    poll();
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  return { data, reachable, now: () => Date.now() / 1000 + skew.current };
}

/** Re-renders the caller every `ms`, for "updated 4 s ago" labels. */
export function useTicker(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => {
    const id = setInterval(() => set((n) => n + 1), ms);
    return () => clearInterval(id);
  }, [ms]);
}

export function ago(seconds: number): string {
  const s = Math.max(0, seconds);
  if (s < 60) return `${Math.round(s)} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 172800) return `${(s / 3600).toFixed(s < 36000 ? 1 : 0)} h`;
  return `${Math.round(s / 86400)} days`;
}
