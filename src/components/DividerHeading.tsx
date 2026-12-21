import type { PropsWithChildren } from "react";

/** Full-bleed numbered section heading ("01  NEXT LAUNCHES") used on the homepage and the AIRIS page. */
export default function DividerHeading(props: PropsWithChildren<{
  index: number
}>) {
  return (
    <h2 className="relative bg-background text-foreground/40 dark:bg-background/0 shadow-sm dark:shadow-none w-screen border-y border-secondary -ml-2 md:-ml-4 lg:-ml-[4rem] text-center py-4 font-mono font-light text-3xl md:text-5xl z-10 uppercase">
      {props.children}
      <span className="absolute left-0 text-foreground/20 bg-deep-background/20 backdrop-blur-lg">0{props.index}</span>
    </h2>
  );
}
