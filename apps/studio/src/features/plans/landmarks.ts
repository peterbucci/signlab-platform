const hand = [
  "wrist",
  "thumb base",
  "thumb knuckle",
  "thumb joint",
  "thumb tip",
  ...["index", "middle", "ring", "little"].flatMap((finger) =>
    ["base", "middle joint", "end joint", "tip"].map((part) => finger + " " + part),
  ),
];
const pose = [
  "Nose",
  "Left inner eye",
  "Left eye",
  "Left outer eye",
  "Right inner eye",
  "Right eye",
  "Right outer eye",
  "Left ear",
  "Right ear",
  "Left mouth corner",
  "Right mouth corner",
  ...[
    "shoulder",
    "elbow",
    "wrist",
    "little finger",
    "index finger",
    "thumb",
    "hip",
    "knee",
    "ankle",
    "heel",
    "foot index",
  ].flatMap((part) => ["Left " + part, "Right " + part]),
];

export const landmarks = Object.fromEntries(
  (
    [
      ["primary", hand],
      ["secondary", hand],
      ["pose", pose],
    ] as const
  ).flatMap(([stream, names]) =>
    names.map((name, i) => [
      stream + "." + i,
      stream === "pose" ? name : (stream === "primary" ? "Primary " : "Secondary ") + name,
    ]),
  ),
);

export function pointName(id: string) {
  return Object.hasOwn(landmarks, id) ? (landmarks[id] ?? id) : id || "Missing landmark";
}
