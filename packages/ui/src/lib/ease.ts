import { motionTokens } from "../components/arc/motion-tokens";

export const EASE_OUT = motionTokens.ease.enter;
export const EASE_IN = motionTokens.ease.exit;
export const EASE_IN_OUT = motionTokens.ease.inOut;
export const EASE_DRAWER = [0.32, 0.72, 0, 1] as const;

export const EASE_OUT_CSS = "cubic-bezier(0.16, 1, 0.3, 1)";

export const SPRING_PRESS = motionTokens.spring.snappy;
export const SPRING_SWAP = motionTokens.spring.responsive;
export const SPRING_PANEL = motionTokens.spring.smooth;
export const SPRING_LAYOUT = motionTokens.spring.morph;

export const SPRING_MOUSE = {
  stiffness: 200,
  damping: 15,
  mass: 0.3,
} as const;

export const SPRING_GLIDE = {
  stiffness: 700,
  damping: 50,
  mass: 0.5,
} as const;

export const SPRING_MORPH = motionTokens.spring.morph;
