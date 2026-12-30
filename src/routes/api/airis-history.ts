import { createFileRoute } from "@tanstack/react-router";
import { AIRIS_BASE } from "@/components/airis/useAirisLive";

/**
 * The last 24 hours of a few AIRIS readings for the graphs on the public /airis page.
 *
 * The ground server's /api/history also carries the raw serial log, command events and internal
 * engineering channels. None of that is meant for the public (oli 2026-12-30: "it must ALL be safe
 * for public distribution"), so this relay reads it server-side and passes on ONLY the numeric
 * series named in PUBLIC_SERIES, averaged into at most MAX_POINTS points each. Nothing else in the
 * upstream answer reaches the browser.
 *
 * A 24 h history query can take ~15 s on the ground server, so answers are cached at the edge for
 * 5 min and refreshed in the background: the ground server sees about one query per 5 min.
 */
const PUBLIC_SERIES = {
  alt_ft: { key: "adapt_alt_ft", scale: 1 },
  jetson_c: { key: "temp_tj_c", scale: 1 },
  power_w: { key: "pwr_in_mw", scale: 0.001 },
} as const;
export type HistoryKey = keyof typeof PUBLIC_SERIES;
export type AirisHistory = { from: number; to: number; series: Record<HistoryKey, [number, number][]> };

const SPAN_S = 24 * 3600;
const MAX_POINTS = 300;

/** Averages [t, v] samples into equal time buckets, so each series is small and evenly spaced. */
export function thin(points: [number, number][], from: number, to: number, scale: number): [number, number][] {
  const n = MAX_POINTS;
  const width = (to - from) / n;
  const sum = new Array<number>(n).fill(0);
  const cnt = new Array<number>(n).fill(0);
  const tsum = new Array<number>(n).fill(0);
  for (const p of points) {
    if (!Array.isArray(p) || typeof p[0] !== "number" || typeof p[1] !== "number" || !Number.isFinite(p[1])) continue;
    const i = Math.floor((p[0] - from) / width);
    if (i < 0 || i >= n) continue;
    sum[i] += p[1];
    tsum[i] += p[0];
    cnt[i] += 1;
  }
  const out: [number, number][] = [];
  for (let i = 0; i < n; i += 1) {
    if (cnt[i]) out.push([Math.round(tsum[i] / cnt[i]), Math.round((sum[i] / cnt[i]) * scale * 100) / 100]);
  }
  return out;
}

export const Route = createFileRoute("/api/airis-history")({
  server: {
    handlers: {
      GET: async () => {
        try {
          const r = await fetch(`${AIRIS_BASE}/api/history?seconds=${SPAN_S}`, { signal: AbortSignal.timeout(25000) });
          if (!r.ok) throw new Error(`ground server answered ${r.status}`);
          const up = (await r.json()) as { series?: Record<string, [number, number][]> };
          const to = Date.now() / 1000;
          const from = to - SPAN_S;
          const series = {} as AirisHistory["series"];
          for (const [name, { key, scale }] of Object.entries(PUBLIC_SERIES) as [HistoryKey, { key: string; scale: number }][]) {
            series[name] = thin(up.series?.[key] ?? [], from, to, scale);
          }
          const body: AirisHistory = { from: Math.round(from), to: Math.round(to), series };
          return new Response(JSON.stringify(body), {
            headers: {
              "content-type": "application/json",
              "cache-control": "public, max-age=0, s-maxage=300, stale-while-revalidate=900",
            },
          });
        } catch (err) {
          return new Response(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }), {
            status: 502,
            headers: { "content-type": "application/json", "cache-control": "no-store" },
          });
        }
      },
    },
  },
});
