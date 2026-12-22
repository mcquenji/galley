import type { HTMLAttributes } from "react";

type El = HTMLAttributes<HTMLElement> & { display?: "block" | "inline"; key?: string | number };
declare module "react" {
  namespace JSX {
    interface IntrinsicElements {
      math: El;
      mfrac: El;
      mrow: El;
      mi: El;
      mo: El;
      mn: El;
      msup: El;
    }
  }
}
