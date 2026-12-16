export const motionTokens = {
  duration: { instant: 0.1, fast: 0.15, exit: 0.14, standard: 0.2, considered: 0.32 },
  ease: {
    enter: [0.16, 1, 0.3, 1],
    exit: [0.32, 0, 0.67, 0],
    standard: [0.22, 1, 0.36, 1],
    inOut: [0.65, 0, 0.35, 1],
  },
  spring: {
    responsive: { type: "spring", visualDuration: 0.2, bounce: 0 },
    gentle: { type: "spring", visualDuration: 0.3, bounce: 0 },
    snappy: { type: "spring", visualDuration: 0.18, bounce: 0 },
    smooth: { type: "spring", visualDuration: 0.26, bounce: 0 },
    morph: { type: "spring", visualDuration: 0.28, bounce: 0 },
  },
  stagger: { char: 0.016, word: 0.04, line: 0.08, item: 0.025 },
} as const;
