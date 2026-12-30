import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";
import DividerHeading from "@/components/DividerHeading";
import { StatField } from "@/components/stat-field";
import PointingDial from "@/components/airis/PointingDial";
import { AIRIS_BASE, ago, useAirisLive, useTicker, type AirisLive, type AirisState } from "@/components/airis/useAirisLive";
import { cn } from "@/lib/utils";
import type { AdaptCam, AdaptCams } from "./api/adapt-cams";
import type { AirisHistory } from "./api/airis-history";

export const Route = createFileRoute("/airis")({
  head: () => ({
    meta: [
      { title: "AIRIS Live | WashU Satellite" },
      {
        name: "description",
        content: "Live status of AIRIS, the WashU Satellite telescope flying on NASA's ADAPT balloon over Antarctica.",
      },
      { property: "og:title", content: "AIRIS, live from Antarctica" },
      {
        property: "og:description",
        content: "Follow our student-built telescope on NASA's ADAPT balloon: where it's pointing, how high it is and what its camera sees.",
      },
      { property: "og:image", content: "https://www.washusatellite.com/projects/airis.png" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AirisLivePage,
});

type Shown = AirisState | "CONNECTING";

// Text colours only: the word is the headline, not a chip. Darker shades in light mode for contrast.
const STATE_TEXT: Record<Shown, string> = {
  IDLE: "text-green-700 dark:text-green-500",
  OBSERVING: "text-accent-red",
  SLEWING: "text-amber-700 dark:text-amber-500",
  SAFE: "text-blue-700 dark:text-blue-400",
  OFFLINE: "text-foreground/50",
  CONNECTING: "text-foreground/50",
};

/** After this long without a word from the gondola, the state is shown greyed out. */
const STALE_S = 300;

/** The homepage's launch-card look (red icon bubble, mono title), kept for the three large media tiles. */
function MediaTile(props: { title: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("min-w-0 rounded-md border border-border bg-background p-4 flex flex-col gap-3", props.className)}>
      <div className="flex flex-row items-center gap-2">
        <h3 className="font-mono uppercase text-sm font-semibold tracking-wide min-w-0">{props.title}</h3>
      </div>
      {props.children}
    </div>
  );
}

/** Plain reading tile: a StatField-style label, one big number, an optional footnote pinned to the bottom. */
function ReadingTile(props: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0 rounded-md border border-border bg-background p-4 flex flex-col gap-2">
      <h3 className="uppercase font-mono text-sm font-semibold tracking-wide">{props.label}</h3>
      {props.children}
    </div>
  );
}

function Reading(props: { value: string; unit?: string; muted?: boolean; small?: boolean }) {
  return (
    <p className={cn("font-mono font-semibold tabular-nums", props.small ? "text-2xl md:text-3xl" : "text-3xl md:text-4xl", props.muted && "text-foreground/50")}>
      {props.value}
      {props.unit && <span className="text-base font-normal text-foreground/60 pl-1">{props.unit}</span>}
    </p>
  );
}

function Note(props: { children: ReactNode; tone?: "ok" | "warn" | "bad"; title?: string; compact?: boolean }) {
  return (
    <p
      title={props.title}
      className={cn(props.compact ? "text-sm text-foreground/60" : "mt-auto pt-1 text-sm text-foreground/60", {
        "text-green-700 dark:text-green-500": props.tone === "ok",
        "text-amber-700 dark:text-amber-500": props.tone === "warn",
        "text-accent-red": props.tone === "bad",
      })}
    >
      {props.children}
    </p>
  );
}

const toF = (c: number) => Math.round(c * 1.8 + 32);

function Temperature(props: { c: number | null; ts: number | null; limit: number; now: number; compact?: boolean }) {
  if (props.c == null || props.ts == null) {
    return (
      <>
        <Reading value="—" muted small={props.compact} />
        <Note compact={props.compact}>No reading yet</Note>
      </>
    );
  }
  const age = props.now - props.ts;
  const stale = age > 600;
  const tone = props.c >= props.limit ? "bad" : props.c >= props.limit - 5 ? "warn" : "ok";
  const word = tone === "bad" ? "Too hot" : tone === "warn" ? "Running warm" : "";
  return (
    <>
      <Reading value={props.c.toFixed(1)} unit={`°C · ${toF(props.c)} °F`} muted={stale} small={props.compact} />
      <Note tone={stale ? undefined : tone} title={`Safe up to ${props.limit} °C`} compact={props.compact}>
        {stale ? `Last reading ${ago(age)} ago` : word}
      </Note>
    </>
  );
}

function describePointing(elev: number) {
  if (elev >= 80) return "Pointing straight up";
  if (elev >= 30) return "Pointing high in the sky";
  if (elev >= 0) return "Pointing low, near the horizon";
  return "Pointing below the horizon";
}

/**
 * Engineering camera. Newer AIRIS servers hand out one JPEG per request (/cam/0/frame), which works
 * everywhere and costs one image every 10 s; older ones only have the MJPEG stream (/cam/0). Each new
 * frame is preloaded off-screen and swapped in when complete, so the picture never blanks between frames.
 */
function CameraFeed(props: { data: AirisLive | null; now: number }) {
  const [good, setGood] = useState<string | null>(null);
  const [stream, setStream] = useState(false);
  const [misses, setMisses] = useState(0);
  const [n, setN] = useState(0);
  const [retry, setRetry] = useState(0);
  const [since] = useState(() => Date.now());
  const waiting = Date.now() - since < 25_000;      // first frames take a few seconds: don't say "off" yet

  useEffect(() => {
    const id = setInterval(() => { if (!document.hidden) setN((x) => x + 1); }, stream ? 30_000 : 10_000);
    return () => clearInterval(id);
  }, [stream]);

  useEffect(() => {
    if (stream) return;
    const url = `${AIRIS_BASE}/cam/0/frame?after=0&n=${n}`;
    const im = new Image();
    im.onload = () => { setGood(url); setMisses(0); };
    im.onerror = () => setMisses((m) => m + 1);
    im.src = url;
    return () => { im.onload = im.onerror = null; };
  }, [n, stream]);

  // A dropped stream is reopened on the next tick; a working one is left alone.
  useEffect(() => { if (stream && !good) setRetry((r) => r + 1); }, [n, stream]); // eslint-disable-line react-hooks/exhaustive-deps

  // Two misses in a row and the server has no single-frame endpoint: fall back to the stream.
  useEffect(() => { if (misses >= 2 && !good) setStream(true); }, [misses, good]);

  const frameTs = props.data?.camera.frame_ts ?? null;
  const age = frameTs ? props.now - frameTs : null;
  const fresh = age !== null && age < 90;
  const src = stream ? `${AIRIS_BASE}/cam/0?r=${retry}` : good;

  return (
    <div className="relative min-h-[14rem] aspect-[4/3] bg-black rounded-sm overflow-hidden border border-border">
      {!good && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-center p-6 bg-[repeating-linear-gradient(45deg,_var(--pattern-fg)_0,_var(--pattern-fg)_1px,_transparent_0,_transparent_50%)] bg-[size:10px_10px] [--pattern-fg:theme(colors.white/6%)]">
          <p className="font-mono uppercase text-sm tracking-wider text-white/70">{waiting ? "Getting frames…" : "Camera off"}</p>
          {!waiting && <p className="text-xs text-white/50 max-w-[18rem]">Frames show up here when the engineering camera is on.</p>}
        </div>
      )}
      {src && (
        <img
          key={stream ? `s${retry}` : "f"}
          src={src}
          alt="Engineering camera view of the telescope on the gondola"
          className="absolute inset-0 w-full h-full object-contain"
          onLoad={() => stream && setGood(src)}
          onError={() => stream && setGood(null)}
        />
      )}
      {good && (
        <span className="absolute left-2 bottom-2 inline-flex items-center gap-2 rounded-sm border border-white/15 bg-black/60 backdrop-blur-md px-2 py-0.5 font-mono text-xs text-white/80">
          <span className={cn("w-1.5 h-1.5 rounded-full", fresh || stream ? "bg-accent-red motion-safe:animate-pulse" : "bg-white/40")} />
          {stream ? "Live stream" : age === null ? "Latest frame" : fresh ? "Live" : `Frame from ${ago(age)} ago`}
        </span>
      )}
    </div>
  );
}

/**
 * CSBF's webcams at the Long Duration Balloon camp near McMurdo, where ADAPT launches. Shown in place of the 3D
 * view until the balloon is up (oli 2026-12-23). They are still JPEGs that CSBF refreshes, so we reload each minute.
 */
const CSBF_CAMS = [
  { key: "N", label: "North", src: "https://www.balloonfacility.com/webcam/CSBFHDCamN.jpg" },
  { key: "S", label: "South", src: "https://www.balloonfacility.com/webcam/CSBFHDCamS.jpg" },
] as const;

function CsbfFeed(props: { now: number }) {
  const [cam, setCam] = useState(0);
  const tick = Math.floor(props.now / 60);
  const c = CSBF_CAMS[cam];
  return (
    <div className="relative aspect-[16/10] bg-black rounded-sm overflow-hidden border border-border">
      <img
        key={c.key}
        src={`${c.src}?t=${tick}`}
        alt={`CSBF ${c.label.toLowerCase()} webcam at the Long Duration Balloon camp, Antarctica`}
        className="absolute inset-0 w-full h-full object-cover"
      />
      <span className="absolute left-2 bottom-2 inline-flex items-center gap-2 rounded-sm border border-white/15 bg-black/60 backdrop-blur-md px-2 py-0.5 font-mono text-xs text-white/80">
        <span className="w-1.5 h-1.5 rounded-full bg-accent-red motion-safe:animate-pulse" />
        CSBF launch camp · {c.label}
      </span>
      <div className="absolute right-2 bottom-2 flex gap-1">
        {CSBF_CAMS.map((k, i) => (
          <button
            key={k.key}
            type="button"
            onClick={() => setCam(i)}
            aria-pressed={i === cam}
            className={cn(
              "rounded-sm border px-2 py-0.5 font-mono text-xs backdrop-blur-md",
              i === cam ? "border-white/40 bg-white/20 text-white" : "border-white/15 bg-black/60 text-white/70 hover:text-white",
            )}
          >
            {k.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The ADAPT team's gondola cameras and CSBF's launch-video flag, read through our /api/adapt-cams relay
 * (adapt-flight.org sends no CORS header). Polled every 10 s; keeps the last good answer if a poll fails.
 */
function useAdaptCams() {
  const [data, setData] = useState<AdaptCams | null>(null);
  const [got, setGot] = useState(0);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const r = await fetch("/api/adapt-cams", { cache: "no-store" });
        if (r.ok) {
          const j = (await r.json()) as AdaptCams;
          if (alive && Array.isArray(j.cams)) {
            setData(j);
            setGot(Date.now() / 1000);
          }
        }
      } catch {
        // keep the last answer
      }
      if (alive) timer = setTimeout(poll, 10_000);
    };
    poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
  return { data, got };
}

/** One ADAPT camera: its newest picture, with how old it is. */
function AdaptCamTile(props: { cam: AdaptCam; atS: number; nowS: number }) {
  const { cam } = props;
  const age = cam.age_s != null ? cam.age_s + Math.max(0, props.nowS - props.atS) : null;
  const fresh = cam.up && age != null && age < 120;
  const src = cam.files[0]?.[1];
  return (
    <MediaTile title={cam.name}>
      <div className="relative aspect-[4/3] bg-black rounded-sm overflow-hidden border border-border">
        {src ? (
          <img
            src={src}
            srcSet={cam.files.map(([w, u]) => `${u} ${w}w`).join(", ")}
            sizes="(min-width:1024px) 30vw, (min-width:640px) 45vw, 95vw"
            width={cam.w}
            height={cam.h}
            alt={`ADAPT ${cam.name.toLowerCase()}, newest picture`}
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <p className="absolute inset-0 flex items-center justify-center font-mono text-xs uppercase tracking-wider text-white/50">
            No picture yet
          </p>
        )}
        <span className="absolute left-2 bottom-2 inline-flex items-center gap-2 rounded-sm border border-white/15 bg-black/60 backdrop-blur-md px-2 py-0.5 font-mono text-xs text-white/80">
          <span className={cn("w-1.5 h-1.5 rounded-full", fresh ? "bg-accent-red motion-safe:animate-pulse" : "bg-white/40")} />
          {age != null ? `${ago(age)} ago` : cam.up ? "Waiting" : "Offline"}
        </span>
      </div>
    </MediaTile>
  );
}

/** CSBF's launch stream. Only shown while adapt-flight.org reports it on air. */
function LaunchVideo(props: { player: string }) {
  return (
    <div className="relative aspect-[16/10] bg-black rounded-sm overflow-hidden border border-border">
      <iframe
        title="ADAPT launch video, live from NASA CSBF"
        src={props.player}
        allow="autoplay; fullscreen; picture-in-picture"
        allowFullScreen
        className="absolute inset-0 w-full h-full border-0"
      />
    </div>
  );
}

/** The last 24 h of public readings, through our /api/airis-history relay. Refreshed every 5 min. */
function useAirisHistory() {
  const [data, setData] = useState<AirisHistory | null>(null);
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const r = await fetch("/api/airis-history");
        if (r.ok) {
          const j = (await r.json()) as AirisHistory;
          if (alive && j.series) setData(j);
        }
      } catch {
        // keep the last answer
      }
      if (alive) timer = setTimeout(poll, 300_000);
    };
    poll();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, []);
  return data;
}

/** A small line chart in the tile style: title, newest value, a line over the last 24 h. */
function HistoryChart(props: {
  title: string;
  unit: string;
  points: [number, number][];
  from: number;
  to: number;
  digits?: number;
  minSpan: number;
  /** Lowest value the axis may show (altitude never goes below 0). */
  floor?: number;
}) {
  const { points, from, to } = props;
  const W = 600;
  const H = 200;
  const pad = { l: 64, r: 8, t: 12, b: 30 };
  const vals = points.map((p) => p[1]);
  let lo = vals.length ? Math.min(...vals) : 0;
  let hi = vals.length ? Math.max(...vals) : 1;
  if (hi - lo < props.minSpan) {
    const mid = (hi + lo) / 2;
    lo = mid - props.minSpan / 2;
    hi = mid + props.minSpan / 2;
  }
  if (props.floor != null && lo < props.floor) {
    hi += props.floor - lo;
    lo = props.floor;
  }
  const x = (t: number) => pad.l + ((t - from) / (to - from)) * (W - pad.l - pad.r);
  const y = (v: number) => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
  // Break the line where the readings stop for more than 20 min, rather than drawing across the gap.
  let d = "";
  points.forEach(([t, v], i) => {
    const gap = i === 0 || t - points[i - 1][0] > 1200;
    d += `${gap ? "M" : "L"}${x(t).toFixed(1)},${y(v).toFixed(1)}`;
  });
  const fmt = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: props.digits ?? 0 });
  const last = points[points.length - 1];
  return (
    <ReadingTile label={props.title}>
      <Reading value={last ? fmt(last[1]) : "—"} unit={last ? props.unit : undefined} muted={!last} />
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto text-accent-red" role="img" aria-label={`${props.title}, last 24 hours`}>
        {[lo, hi].map((v) => (
          <g key={v}>
            <line x1={pad.l} x2={W - pad.r} y1={y(v)} y2={y(v)} className="stroke-border" strokeDasharray="3 4" />
            <text x={pad.l - 6} y={y(v) + 6} textAnchor="end" className="fill-foreground/50 font-mono" fontSize="17">
              {fmt(v)}
            </text>
          </g>
        ))}
        <text x={pad.l} y={H - 6} className="fill-foreground/50 font-mono" fontSize="17">24 h ago</text>
        <text x={W - pad.r} y={H - 6} textAnchor="end" className="fill-foreground/50 font-mono" fontSize="17">now</text>
        {d && <path d={d} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />}
        {!d && (
          <text x={W / 2} y={H / 2} textAnchor="middle" className="fill-foreground/50 font-mono" fontSize="18">No readings in the last 24 h</text>
        )}
      </svg>
    </ReadingTile>
  );
}

/**
 * Live view panels (oli 2026-12-30):
 *   big slot:  engineering camera, or the 3D view while the camera has sent nothing for ENG_STALE_S
 *   side slot: below 10,000 ft the CSBF launch video while it is on air, else the launch-site webcam;
 *              above 10,000 ft the 3D view (or the engineering camera's last frame when the 3D view is in the big slot)
 */
const ENG_STALE_S = 180;
const ALOFT_FT = 10_000;   // show the 3D view once ADAPT is above this; below it (or with no GPS yet) the CSBF camp webcam

function dm(v: number, pos: string, neg: string) {
  const a = Math.abs(v), d = Math.floor(a), m = (a - d) * 60;
  return `${d}° ${m.toFixed(2).padStart(5, "0")}′ ${v >= 0 ? pos : neg}`;
}

function kmBetween(a: [number, number], b: [number, number]) {
  const R = 6371, r = Math.PI / 180, dp = (b[0] - a[0]) * r, dl = (b[1] - a[1]) * r;
  const h = Math.sin(dp / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Distance flown along ADAPT's GPS track (great-circle legs). Steps under 0.3 km are GPS jitter on the ground and are
// held until the balloon has really moved, so a parked gondola adds nothing.
function trackKm(track: [number, number, number][] | undefined, last: [number, number] | null) {
  if (!track || track.length === 0) return null;
  let km = 0, anchor: [number, number] = [track[0][0], track[0][1]];
  const pts: [number, number][] = track.map((t) => [t[0], t[1]]);
  if (last) pts.push(last);
  for (const q of pts) {
    const d = kmBetween(anchor, q);
    if (d >= 0.3) { km += d; anchor = q; }
  }
  return km;
}

const COMPASS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const compass = (deg: number) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

function AirisLivePage() {
  const { data, reachable, now: clock } = useAirisLive();
  useTicker(1000);
  const now = clock();

  const silentFor = data?.last_data_ts ? now - data.last_data_ts : null;
  const stale = silentFor !== null && silentFor > STALE_S;
  const state: Shown = !data ? (reachable ? "CONNECTING" : "OFFLINE") : !reachable ? "OFFLINE" : data.state;
  const detail = !reachable
    ? "Can't reach the ground station right now. Retrying."
    : !data
      ? "Connecting to the ground station…"
      : stale && state !== "OFFLINE"
        ? `Last heard from AIRIS ${ago(silentFor!)} ago`
        : data.detail;
  const p = data?.pointing ?? null;
  const a = data?.adapt ?? null;
  // Latches once above 10,000 ft so it can't flicker; drops back only below 8,000 ft (a landing).
  const [aloft, setAloft] = useState(false);
  const altFt = a?.alt_ft ?? null;
  useEffect(() => {
    if (altFt == null) return;
    if (altFt > ALOFT_FT) setAloft(true);
    else if (altFt < ALOFT_FT * 0.8) setAloft(false);
  }, [altFt]);
  const unhomed = !!p && !p.calibrated;      // encoders not zeroed on their index: the reported angles mean nothing
  const pk = p && p.calibrated ? p : null;  // pointing we can show
  const adapt = useAdaptCams();
  const hist = useAirisHistory();
  const onAir = adapt.data?.video.on === true;
  // Engineering camera without a new frame for 3 min (or never): the 3D view takes its big slot until a
  // frame arrives (oli 2026-12-30). Not decided until the first feed answer, so the page doesn't flash.
  const frameTs = data?.camera?.frame_ts ?? null;
  const engStale = !!data && (frameTs == null || now - frameTs > ENG_STALE_S);
  const engCam = (
    <MediaTile title="Engineering camera">
      <CameraFeed data={data} now={now} />
    </MediaTile>
  );
  const threeD = (
    <MediaTile title="3D view">
      <div className="relative aspect-[16/10] bg-black rounded-sm overflow-hidden border border-border">
        <iframe
          title="3D view of AIRIS on the ADAPT gondola"
          src={`${AIRIS_BASE}/?embed=3d`}
          loading="lazy"
          className={cn("absolute inset-0 w-full h-full border-0", unhomed && "opacity-40")}
        />
        {unhomed && (
          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <p className="rounded-sm border border-white/15 bg-black/70 backdrop-blur-md px-3 py-1.5 font-mono text-xs uppercase tracking-wider text-amber-500">
              Not homed · position unknown
            </p>
          </div>
        )}
      </div>
    </MediaTile>
  );
  const fixAge = a?.fix_ts ? now - a.fix_ts : null;
  const flownKm = trackKm(data?.track, a ? [a.lat, a.lon] : null);
  const fromMcm = a ? kmBetween([-77.846, 166.676], [a.lat, a.lon]) : null;

  return (
    <div className="flex-1 overflow-x-hidden">
      <main>
        {/* Hero, in the homepage banner's type: mono chip, gradient lowercase headline. */}
        <section className="relative pt-28 md:pt-40 pb-12 px-4 lg:px-[4rem] overflow-hidden">
          {/* The drawing fills only the middle of the square PNG: crop to it so it sits whole inside the header. */}
          <div aria-hidden className="pointer-events-none absolute right-4 lg:right-[4rem] top-20 md:top-24 bottom-6 aspect-[1653/928] max-w-[55%] hidden md:block overflow-hidden opacity-70 dark:opacity-60">
            <img src="/projects/airis.png" alt="" className="absolute max-w-none" style={{ width: "116.15%", left: "-9.07%", top: "-64.98%" }} />
          </div>
          <div className="relative flex flex-col items-start gap-4 max-w-[46rem]">
            <h1 className="font-black text-6xl md:text-8xl uppercase text-foreground dark:text-white pb-2 dark:drop-shadow-[0_1.2px_1.2px_rgba(0,0,0,0.8)]">
              AIRIS
            </h1>
          </div>
        </section>

        <div className="relative border-t border-border bg-deep-background">
          <div className="flex flex-col px-2 md:px-4 lg:px-[4rem] gap-8 relative">
            <div className="border-border md:border-x pb-12">
              <div className="dots-vertical hidden dark:block absolute z-0 left-0 top-0 w-[10rem] opacity-60 h-full bg-repeat-y" />
              <div className="relative flex-1 flex flex-col">
                <DividerHeading index={1}>Live View</DividerHeading>
                <div className="py-8 px-0 md:px-4 grid gap-4 items-start lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
                  {engStale ? threeD : engCam}
                  {aloft ? (engStale ? engCam : threeD) : onAir ? (
                    <MediaTile title="Launch video">
                      <LaunchVideo player={adapt.data!.video.player} />
                    </MediaTile>
                  ) : (
                    <MediaTile title="Launch site">
                      <CsbfFeed now={now} />
                    </MediaTile>
                  )}
                </div>
                {adapt.data && adapt.data.cams.length > 0 && (
                  <div className="pb-8 px-0 md:px-4 flex flex-col gap-2">
                    <div className="grid gap-4 sm:grid-cols-2">
                      {adapt.data.cams.map((c) => (
                        <AdaptCamTile key={c.id} cam={c} atS={adapt.got} nowS={Date.now() / 1000} />
                      ))}
                    </div>
                    <p className="text-sm text-foreground/60">
                      ADAPT gondola cameras, from the ADAPT team at{" "}
                      <a href="https://adapt-flight.org/" target="_blank" rel="noopener" className="underline hover:text-foreground">
                        adapt-flight.org
                      </a>
                      .
                    </p>
                  </div>
                )}

                <DividerHeading index={2}>Telemetry</DividerHeading>
                <div className="py-8 px-0 md:px-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <ReadingTile label="Pointing">
                    <div className="flex flex-row items-center justify-between gap-3">
                      <div className="flex flex-col gap-1 font-mono tabular-nums">
                        <p className={cn("text-2xl md:text-3xl font-semibold", (!pk || stale) && "text-foreground/50")}>
                          {pk ? `${pk.elev.toFixed(1)}°` : "—"} <span className="text-sm font-normal text-foreground/60">elev</span>
                        </p>
                        <p className={cn("text-2xl md:text-3xl font-semibold", (!pk || stale) && "text-foreground/50")}>
                          {pk ? `${pk.az.toFixed(1)}°` : "—"} <span className="text-sm font-normal text-foreground/60">az</span>
                        </p>
                      </div>
                      <PointingDial elev={pk?.elev} az={pk?.az} calibrated={!!pk} className="max-w-[8.5rem] xl:max-w-[7rem] 2xl:max-w-[8.5rem]" />
                    </div>
                    <Note tone={unhomed ? "warn" : undefined} title="Elevation is degrees above the horizon. Azimuth is measured from the front of the gondola, not from compass north.">
                      {unhomed ? "Not homed, position unknown" : pk ? describePointing(pk.elev) : "No position yet"}
                    </Note>
                  </ReadingTile>
                  <div className="flex flex-col gap-4">
                    <ReadingTile label="Altitude">
                      <Reading value={a ? Math.round(a.alt_ft).toLocaleString("en-US") : "—"} unit={a ? "ft" : undefined} muted={!a || (fixAge !== null && fixAge > 1800)} />
                      <Note tone={fixAge !== null && fixAge > 1800 ? "warn" : undefined}>
                        {a ? `${(a.alt_ft * 0.0003048).toFixed(1)} km` : "No GPS fix yet"}
                        {fixAge !== null && fixAge > 1800 ? ` · fix ${ago(fixAge)} old` : ""}
                      </Note>
                    </ReadingTile>
                    <ReadingTile label="Distance traveled">
                      <Reading value={flownKm != null ? Math.round(flownKm).toLocaleString("en-US") : "—"} unit={flownKm != null ? "km" : undefined} muted={flownKm == null || flownKm < 1} />
                      {flownKm != null && <Note>{Math.round(flownKm * 0.621371).toLocaleString("en-US")} mi along ADAPT&rsquo;s track</Note>}
                    </ReadingTile>
                  </div>
                  <ReadingTile label="Temperatures">
                    <div className="flex flex-col gap-3">
                      <div className="flex flex-col">
                        <p className="uppercase font-mono text-xs font-semibold">Jetson</p>
                        <Temperature c={data?.jetson_c ?? null} ts={data?.jetson_ts ?? null} limit={95} now={now} compact />
                      </div>
                      <div className="flex flex-col">
                        <p className="uppercase font-mono text-xs font-semibold">Camera sensor</p>
                        <Temperature c={data?.camera_c ?? null} ts={data?.camera_ts ?? null} limit={data?.camera_limit_c ?? 65} now={now} compact />
                      </div>
                    </div>
                  </ReadingTile>
                  <div className="flex flex-col gap-4">
                    <ReadingTile label="Mode">
                      <div className="flex flex-col gap-1" aria-live="polite">
                        <p className={cn("flex items-center gap-3 font-mono font-semibold text-2xl md:text-3xl tracking-[0.12em]", STATE_TEXT[state], stale && "opacity-50")}>
                          <span className="sr-only">AIRIS status: </span>
                          <span aria-hidden className={cn("w-2.5 h-2.5 rounded-full bg-current", state !== "OFFLINE" && state !== "CONNECTING" && !stale && "motion-safe:animate-pulse")} />
                          {state === "CONNECTING" ? "…" : state}
                        </p>
                        <Note>{detail}</Note>
                        <p className="font-mono text-xs text-foreground/50 tabular-nums">
                          {data ? `Updated ${ago(Math.max(0, now - data.ts))} ago` : "\u00a0"}
                        </p>
                      </div>
                    </ReadingTile>
                    <ReadingTile label="Images taken">
                      <Reading value={data?.images_taken != null ? data.images_taken.toLocaleString("en-US") : "—"} muted={data?.images_taken == null} />
                    </ReadingTile>
                  </div>
                </div>

                <DividerHeading index={3}>Flight Track</DividerHeading>
                <div className="py-8 px-0 md:px-4">
                  <MediaTile title="ADAPT position">
                    <div className="grid gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] items-start">
                      <div className="relative aspect-square w-full max-w-[44rem] mx-auto bg-deep-background rounded-sm border border-border overflow-hidden">
                        <img
                          src={`https://www.csbf.nasa.gov/map/balloon11/balloon11.png?t=${Math.floor(now / 60)}`}
                          alt="ADAPT's flight track over Antarctica, from the Columbia Scientific Balloon Facility"
                          className="absolute inset-0 w-full h-full object-cover"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-5 lg:pt-2">
                        <StatField title="Latitude" value={a ? dm(a.lat, "N", "S") : "—"} />
                        <StatField title="Longitude" value={a ? dm(a.lon, "E", "W") : "—"} />
                        <StatField title="Ground speed" value={a?.speed_kt != null ? `${a.speed_kt.toFixed(1)} kt · ${Math.round(a.speed_kt * 1.852)} km/h` : "—"} />
                        <StatField title="Heading" value={a?.heading_deg != null ? `${String(Math.round(a.heading_deg)).padStart(3, "0")}° ${compass(a.heading_deg)}` : "—"} />
                        <StatField title="From McMurdo" value={fromMcm !== null ? `${Math.round(fromMcm).toLocaleString("en-US")} km` : "—"} />
                        <StatField
                          title="GPS fix"
                          value={a?.fix_ts ? `${new Date(a.fix_ts * 1000).toISOString().slice(11, 16)} UTC` : "—"}
                        />
                        <p className="col-span-2 text-sm text-foreground/60">
                          {fixAge !== null ? `Position updated ${ago(fixAge)} ago.` : "Waiting for the first GPS fix."}
                        </p>
                      </div>
                    </div>
                  </MediaTile>
                </div>

                {hist && (
                  <>
                    <DividerHeading index={4}>Last 24 Hours</DividerHeading>
                    <div className="py-8 px-0 md:px-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                      <HistoryChart title="ADAPT altitude" unit="ft" points={hist.series.alt_ft} from={hist.from} to={hist.to} minSpan={1000} floor={0} />
                      <HistoryChart title="Jetson temperature" unit="°C" points={hist.series.jetson_c} from={hist.from} to={hist.to} digits={1} minSpan={4} />
                      <HistoryChart title="Jetson power" unit="W" points={hist.series.power_w} from={hist.from} to={hist.to} digits={1} minSpan={1} />
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
