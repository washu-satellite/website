import { cn } from "@/lib/utils";

/**
 * Where the telescope points, drawn as a sky chart: the centre is straight up, the dashed ring is the
 * horizon, the rim is straight down. Azimuth is measured from the front of the gondola (top).
 */
export default function PointingDial(props: { elev?: number; az?: number; calibrated?: boolean; className?: string }) {
  const R = 50;
  const has = props.elev !== undefined && props.az !== undefined;
  const r = has ? ((90 - Math.max(-90, Math.min(90, props.elev!))) / 180) * R : 0;
  const x = has ? r * Math.sin((props.az! * Math.PI) / 180) : 0;
  const y = has ? -r * Math.cos((props.az! * Math.PI) / 180) : 0;

  return (
    <svg viewBox="-62 -66 124 132" className={cn("w-full max-w-[11rem]", props.className)} aria-hidden>
      <circle r={R} className="fill-deep-background stroke-foreground/25" />
      <circle r={R / 2} fill="none" className="stroke-foreground/30" strokeDasharray="2 3" />
      <line x1={-R} x2={R} className="stroke-foreground/10" />
      <line y1={-R} y2={R} className="stroke-foreground/10" />
      <text y={-R - 5} textAnchor="middle" className="fill-foreground/60 font-mono" fontSize="10">front</text>
      <text y={R / 2 + 11} textAnchor="middle" className="fill-foreground/60 font-mono" fontSize="9">horizon</text>
      {has && (
        <>
          <line x1={0} y1={0} x2={x} y2={y} strokeWidth={1.4} className={props.calibrated ? "stroke-accent-red" : "stroke-foreground/40"} />
          <circle cx={x} cy={y} r={4.5} strokeWidth={2} className={cn("stroke-background", props.calibrated ? "fill-accent-red" : "fill-foreground/40")} />
        </>
      )}
    </svg>
  );
}
