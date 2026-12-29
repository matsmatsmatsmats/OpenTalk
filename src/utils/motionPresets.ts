import type {Transition} from 'motion/react';

// Editorial & architectural monochrome curves — smooth deceleration, zero childish bounce.
export const EASE_ARCHITECTURAL = [0.22, 1, 0.36, 1] as const;
export const EASE_APERTURE = [0.16, 1, 0.3, 1] as const;
export const EASE_TACTILE = [0.25, 1, 0.5, 1] as const;
export const EASE_VEIL = [0.4, 0, 0.2, 1] as const;

export const TRANSITION_BACKDROP: Transition = {
  duration: 0.22,
  ease: EASE_VEIL,
};

export const TRANSITION_MODAL_DIALOG: Transition = {
  duration: 0.26,
  ease: EASE_ARCHITECTURAL,
};

export const TRANSITION_STUDIO_APERTURE: Transition = {
  duration: 0.28,
  ease: EASE_APERTURE,
};

export const TRANSITION_SHEET_UP: Transition = {
  duration: 0.28,
  ease: EASE_ARCHITECTURAL,
};

export const TRANSITION_DRAWER_SLIDE: Transition = {
  duration: 0.28,
  ease: EASE_ARCHITECTURAL,
};

export const TRANSITION_POPOVER_REVEAL: Transition = {
  duration: 0.18,
  ease: EASE_TACTILE,
};

export const TRANSITION_STEP_SWITCH: Transition = {
  duration: 0.22,
  ease: EASE_ARCHITECTURAL,
};

export const TRANSITION_VIEW_CROSSFADE: Transition = {
  duration: 0.2,
  ease: EASE_ARCHITECTURAL,
};

export const TRANSITION_MICRO_CONTROL: Transition = {
  duration: 0.16,
  ease: EASE_TACTILE,
};

export const TRANSITION_BANNER_DROP: Transition = {
  duration: 0.26,
  ease: EASE_APERTURE,
};

export const TRANSITION_LIGHTBOX_FRAME: Transition = {
  duration: 0.24,
  ease: EASE_ARCHITECTURAL,
};
