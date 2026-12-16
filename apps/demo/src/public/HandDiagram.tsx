// Schematic positions in wrist-relative drawing units. No capture or tracking data.
const fingers = [
  [
    [-43, -31],
    [-70, -63],
    [-101, -82],
    [-123, -109],
  ],
  [
    [-50, -110],
    [-61, -166],
    [-67, -202],
    [-71, -233],
  ],
  [
    [-12, -121],
    [-14, -187],
    [-15, -226],
    [-16, -264],
  ],
  [
    [23, -115],
    [32, -175],
    [38, -213],
    [42, -242],
  ],
  [
    [55, -98],
    [72, -143],
    [84, -169],
    [94, -192],
  ],
] as const;
const poses = [
  "translate(282 132) rotate(-61) scale(.43)",
  "translate(320 157) rotate(-14) scale(.43)",
  "translate(308 238) rotate(161) scale(.43)",
];

export function HandDiagram({ step }: { step?: number }) {
  const overview = step === undefined;
  return (
    <figure>
      <figcaption>
        <span>{overview ? "Hand landmarks" : "Hello · Illustration"}</span>
        <span>{overview ? "21 points" : `0${step + 1} / 03`}</span>
      </figcaption>
      <svg
        viewBox="0 0 440 365"
        role="img"
        aria-label={
          overview
            ? "Open hand with a dot at the wrist and four points on each finger"
            : "Illustration of the hand position for the selected step"
        }
      >
        <g stroke="#8bbeb5" strokeWidth="1.5" fill="none">
          {overview ? (
            <path d="M30 52v-22h22m336 0h22v22M30 313v22h22m336 0h22v-22" />
          ) : (
            <>
              <path d="M19 349v-32q3-52 62-67l28-9q19-6 19-32 M196 209q0 26 20 32l28 9q59 15 61 67v32" />
              <path d="M99 143C84 23 240 23 225 143c-5 36-35 80-63 80s-58-44-63-80Z" />
              <path d="M121 134q8-5 17 0m47 0q8-5 17 0m-40 3-5 22h8m-17 21q14 10 28 0" />
              <path d="M282 132 Q307 132 320 157Q338 194 308 238" strokeDasharray="4 6" />
            </>
          )}
        </g>
        <g transform={overview ? "translate(220 318) rotate(7)" : poses[step]}>
          <g stroke="#7ce0c5" strokeWidth={overview ? 3 : 6} strokeLinejoin="round" fill="none">
            <polyline
              points={fingers
                .slice(1)
                .map((f) => f[0].join(","))
                .join(" ")}
            />
            {fingers.map((finger, i) => (
              <polyline
                key={i}
                points={
                  (i === 2 || i === 3 ? "" : "0,0 ") + finger.map((p) => p.join(",")).join(" ")
                }
              />
            ))}
          </g>
          <g fill="#d8ff87" stroke="#113c38" strokeWidth={overview ? 2 : 3}>
            {fingers.flat().map(([x, y], i) => (
              <circle key={i} cx={x} cy={y} r={overview ? 6.8 : 11} />
            ))}
            <circle r={overview ? 8 : 13} />
          </g>
        </g>
      </svg>
    </figure>
  );
}
