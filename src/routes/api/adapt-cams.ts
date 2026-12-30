import { createFileRoute } from "@tanstack/react-router";

/**
 * Relays the ADAPT team's live camera index (adapt-flight.org/live/cams.json) for the /airis page.
 * Their JSON sends no CORS header, so the browser can't read it from our origin; the pictures
 * themselves are plain <img> loads and come straight from adapt-flight.org.
 *
 * Only the gondola cameras and the launch-video flag are passed on. The LDB camp webcams in their
 * "site" list are left out on purpose (oli 2026-12-30: "dont do ldb camp"), and so is Camera 1,
 * which is the AIRIS engineering camera itself.
 *
 * The edge caches each answer for 5 s, so however many people watch, adapt-flight.org sees about
 * one request every 5 s from us.
 */
const SOURCE = "https://adapt-flight.org";
/** adapt-flight.org's id for the AIRIS engineering camera ("Camera 1" there). */
const AIRIS_CAM_ID = "4207";
/** CSBF's launch stream, the same player adapt-flight.org embeds. */
const LAUNCH_PLAYER = "https://video.ibm.com/embed/18058693?autoplay=true";

type SourceCam = {
  id: string;
  status?: { pi_connected?: boolean; camera?: boolean; last_frame_age_s?: number | null };
  img?: { w: number; ht: number; files: [number, string][] };
};
type SourceIndex = { at?: number; cams?: SourceCam[]; video?: { on?: boolean; last?: number | null } };

export type AdaptCam = {
  id: string;
  name: string;
  /** Seconds since the camera's newest picture, as of `at`; null when it has never sent one. */
  age_s: number | null;
  up: boolean;
  w: number;
  h: number;
  /** [width, absolute URL], smallest first, nothing over 1280 px wide. */
  files: [number, string][];
};
export type AdaptCams = {
  /** Unix ms when adapt-flight.org built the index. */
  at: number | null;
  cams: AdaptCam[];
  video: { on: boolean | null; last: number | null; player: string };
};

export function trimIndex(src: SourceIndex): AdaptCams {
  const cams = (src.cams ?? []).map((c, i): AdaptCam => {
    const files = (c.img?.files ?? [])
      .filter(([w]) => w <= 1280)
      .sort((a, b) => a[0] - b[0])
      .map(([w, f]): [number, string] => [w, `${SOURCE}/live/cam/${encodeURIComponent(f)}`]);
    return {
      id: String(c.id),
      name: `Camera ${i + 1}`,
      age_s: c.status?.last_frame_age_s ?? null,
      up: !!(c.status?.pi_connected && c.status?.camera),
      w: c.img?.w ?? 4,
      h: c.img?.ht ?? 3,
      files,
    };
  })
    // ADAPT's Camera 1 is our own engineering camera, already the page's big tile (oli 2026-12-30).
    .filter((c) => c.id !== AIRIS_CAM_ID);
  return {
    at: src.at ?? null,
    cams,
    video: {
      on: typeof src.video?.on === "boolean" ? src.video.on : null,
      last: src.video?.last ?? null,
      player: LAUNCH_PLAYER,
    },
  };
}

export const Route = createFileRoute("/api/adapt-cams")({
  server: {
    handlers: {
      GET: async () => {
        try {
          const r = await fetch(`${SOURCE}/live/cams.json`, {
            headers: { accept: "application/json" },
            signal: AbortSignal.timeout(8000),
          });
          if (!r.ok) throw new Error(`adapt-flight.org answered ${r.status}`);
          const body = trimIndex((await r.json()) as SourceIndex);
          return new Response(JSON.stringify(body), {
            headers: {
              "content-type": "application/json",
              "cache-control": "public, max-age=0, s-maxage=5, stale-while-revalidate=25",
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
