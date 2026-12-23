import type { ReactNode } from "react";

/** Line drawings for the palettes, in the proportions the real shapes have. */
export function Icon({ children, wide }: { children: ReactNode; wide?: boolean }) {
  return (
    <svg
      viewBox={wide ? "0 0 40 24" : "0 0 28 20"}
      className={wide ? "h-6 w-10" : "h-5 w-7"}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}
const PATHS: Record<string, ReactNode> = {
  rect: <path d="M3 4h22v12H3z" />,
  rounded: <rect x="3" y="4" width="22" height="12" rx="4" />,
  pill: <rect x="3" y="4.5" width="22" height="11" rx="5.5" />,
  circle: <circle cx="14" cy="10" r="7" />,
  ellipse: <ellipse cx="14" cy="10" rx="11" ry="6.5" />,
  diamond: <path d="M14 2l11.5 8L14 18 2.5 10z" />,
  parallelogram: <path d="M7.5 4H26l-5.5 12H2z" />,
  cylinder: (
    <path d="M6 5v10c0 1.7 3.6 2.8 8 2.800s8-1.1 8-2.800V5M6 5c0-1.7 3.6-2.8 8-2.800S22 3.3 22 5s-3.6 2.8-8 2.800S6 6.7 6 5z" />
  ),
  hexagon: <path d="M8 3.500h12l5.5 6.5-5.5 6.500H8L2.5 10z" />,
  double: (
    <>
      <circle cx="14" cy="10" r="7.5" />
      <circle cx="14" cy="10" r="4.8" />
    </>
  ),
  class: <path d="M4 2.500h20v15H4zM4 7h20M4 12.500h20" />,
  interface: <path d="M4 2.500h20v15H4zM4 10h20M9.5 5h1M12.7 7.500h3M17.5 5h1" />,
  formula: (
    <path d="M9 4.500h8.500M13 4.500c0 5-1 11-4 11M16.5 4.500c-.5 6-.5 10 1.5 11 .8.3 1.7 0 2.3-.7" />
  ),
  text: <path d="M8 5.500V4h12v1.500M14 4v12M11.5 16h5" />,
};
export const shapeIcon = (id: string) => <Icon>{PATHS[id] ?? PATHS.rect}</Icon>;

const HEADS: Record<string, ReactNode> = {
  arrow: <path d="M3 10h16M25 10l-7-3v6z" fill="currentColor" />,
  line: <path d="M3 10h22" />,
  inherits: <path d="M2 10h15M25 10l-8-4.500v9z" />,
  implements: <path d="M2 10h3M8.5 10h3M15 10h2M25 10l-8-4.500v9z" />,
  uses: <path d="M2 10h3.500M9 10h3.500M16 10h3.500M20 6l5 4-5 4" />,
  aggregates: <path d="M2 10l5-3 5 3-5 3zM12 10h14" />,
  composes: (
    <>
      <path d="M2 10l5-3 5 3-5 3z" fill="currentColor" />
      <path d="M12 10h14" />
    </>
  ),
  maps: <path d="M3 10h22M20.5 6c1 2.5 2.5 3.5 4.5 4-2 .5-3.5 1.5-4.5 4" />,
  injects: (
    <path d="M6 5.500c-4 0-4 4.5 0 4.500h19M20.5 6c1 2.5 2.5 3.5 4.5 4-2 .5-3.5 1.5-4.5 4" />
  ),
  surjects: (
    <path d="M3 10h22M20.5 6c1 2.5 2.5 3.5 4.5 4-2 .5-3.5 1.5-4.5 4M16 6c1 2.5 2.5 3.5 4.5 4-2 .5-3.5 1.5-4.5 4" />
  ),
  equals: <path d="M3 8h22M3 12h22" />,
};
export const arrowIcon = (id: string) => <Icon>{HEADS[id]}</Icon>;

const DRAWINGS: Record<string, ReactNode> = {
  wire: <path d="M3 15h11V5h11" />,
  corners: <path d="M3 5h7v10h8V5h7" />,
  open: <circle cx="14" cy="10" r="2.800" />,
  line: <path d="M4 16L24 4" />,
  arrow: (
    <>
      <path d="M4 16L20 6.4" />
      <path d="M24 4l-6.400 1.300 2.700 4.400z" fill="currentColor" />
    </>
  ),
  lines: <path d="M3 15l6-10 8 9 8-9" />,
  curve: <path d="M3 14c4-13 8-10 11-4s7 6 11-5" />,
  bezier: <path d="M4 16C4 4 24 16 24 4M4 16V8M24 4v8" />,
  pen: <path d="M5 16l1.200-4.500L17 2.500l3.500 3.500L9.500 15zM14.500 4.700l3.500 3.500" />,
  arc: <path d="M4 15a10.500 10.500 0 0 1 20 0" />,
  rect: <path d="M3 4h22v12H3z" />,
  circle: <circle cx="14" cy="10" r="7" />,
  ellipse: <ellipse cx="14" cy="10" rx="11" ry="6" />,
  polygon: <path d="M5 16L9 4l11 1 4 9-9-3z" />,
  dot: <circle cx="14" cy="10" r="2.500" fill="currentColor" />,
  text: PATHS.text,
  formula: PATHS.formula,
  axes: <path d="M7 18V3M4.500 5.500L7 3l2.500 2.500M4 15h20M21.500 12.500L24 15l-2.500 2.500" />,
  grid: <path d="M4 3h20v14H4zM10.700 3v14M17.300 3v14M4 7.700h20M4 12.300h20" />,
  angle: <path d="M24 16H4L18 3M12 16c0-2-.7-4-2.300-5.300" />,
};
export const drawIcon = (id: string) => <Icon>{DRAWINGS[id]}</Icon>;

const PLOTS: Record<string, ReactNode> = {
  function: <path d="M3 10c3-10 7-10 11 0s8 10 11 0" />,
  line: (
    <>
      <path d="M4 15l6-7 7 4 7-8" />
      <path d="M4 15h.01M10 8h.01M17 12h.01M24 4h.01" strokeWidth="3.500" />
    </>
  ),
  points: <path d="M5 15h.01M9 9h.01M13 13h.01M16 6h.01M20 10h.01M24 4h.01" strokeWidth="3.500" />,
  bars: <path d="M5 9h4v8H5zM12 3h4v14h-4zM19 7h4v10h-4z" fill="currentColor" />,
  stems: (
    <>
      <path d="M3 17h22M6 17V9M12 17V4M18 17v-6M23 17V7" />
      <path d="M6 9h.01M12 4h.01M18 11h.01M23 7h.01" strokeWidth="3.500" />
    </>
  ),
  area: (
    <>
      <path d="M4 17v-5l6-6 7 4 7-6v13z" fill="currentColor" fillOpacity="0.3" stroke="none" />
      <path d="M4 12l6-6 7 4 7-6" />
    </>
  ),
  code: <path d="M10 5l-5 5 5 5M18 5l5 5-5 5" />,
};
export const plotIcon = (id: string) => <Icon>{PLOTS[id]}</Icon>;
