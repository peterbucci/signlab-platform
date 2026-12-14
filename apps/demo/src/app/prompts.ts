import type { Gesture } from "../accuracy/guidedTest";

export type { Gesture };
export const prompts = {
  hello: ["Hello", "Bring your open hand to your forehead, then move it outward."],
  no: ["No", "Bring your index and middle fingers down to meet your thumb."],
  please: ["Please", "Move a flat hand in a small circle over your chest."],
  thank_you: ["Thank you", "Start with fingertips at your chin and move your hand forward."],
  yes: ["Yes", "Make a loose fist and nod it up and down at the wrist."],
} as const satisfies Record<Gesture, readonly [string, string]>;
