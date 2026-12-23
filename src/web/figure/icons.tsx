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
