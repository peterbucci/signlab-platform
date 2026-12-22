import { useState, type ReactNode } from "react";
import { Button } from "../ui/Controls";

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

// Hold the opening pose, move outward and then lower the hand to rest.
// Keep the fingertips inside the frame throughout the final rotation.
function pose(seconds: number) {
  const move = Math.max(0, Math.min(1, (seconds - 1.5) / 3.3));
  const finish = Math.max(0, (seconds - 4.8) / 1.2);
  const x = 294 + 67 * move - 24 * finish;
  const y = 142 + 25 * move + 81 * finish;
  const angle = -63 + 47 * move + 166 * finish;
  return `translate(${x} ${y}) rotate(${angle}) scale(.51)`;
}

const lines = (
  <>
    <polyline
      points={fingers
        .slice(1)
        .map((f) => f[0].join(","))
        .join(" ")}
    />
    {fingers.map((finger, i) => (
      <polyline
        key={i}
        points={(i === 2 || i === 3 ? "" : "0,0 ") + finger.map((p) => p.join(",")).join(" ")}
      />
    ))}
  </>
);

const points = [[0, 0], ...fingers.flat()].map(([x, y], i) => (
  <circle
    key={i}
    cx={x}
    cy={y}
    r={i % 4 === 0 ? 8 : 5.8}
    fill={i % 4 === 0 ? "#ffcb80" : "#defdf0"}
  />
));

export function HandDiagram({
  seconds,
  showLines,
  children,
}: {
  seconds?: number;
  showLines: boolean;
  children: ReactNode;
}) {
  const overview = seconds === undefined;
  return (
    <figure className="frame">
      <figcaption className="between">
        <span className="eyebrow">
          <span className="indicator" />
          {overview ? "Hand landmarks" : "Hello · Illustration"}
        </span>
        <span className="eyebrow">{overview ? "21 points" : "3 stages"}</span>
      </figcaption>
      <svg
        viewBox="0 0 520 390"
        role="img"
        aria-label={
          overview
            ? "Open hand with a dot at the wrist and four points on each finger"
            : "Illustrated Hello gesture from forehead to rest"
        }
      >
        <defs>
          <pattern id="dots" x="4" y="5" width="16" height="16" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r=".9" fill="#76b7a5" opacity=".38" />
          </pattern>
        </defs>
        <rect width="520" height="390" fill="url(#dots)" />
        <g stroke="#63978b" strokeWidth="1.4" fill="none">
          <path d="M32 56V32h24m408 0h24v24M32 334v24h24m408 0h24v-24" />
          {overview ? (
            <>
              <circle cx="260" cy="195" r="159" strokeDasharray="4 8" opacity=".48" />
              <circle cx="260" cy="195" r="117" opacity=".24" />
              <path d="M137 197H74m191 131h123m-91-270h112" strokeDasharray="3 4" />
              <g fill="#aee8d9" stroke="none" fontSize="13" fontFamily="monospace">
                <text x="73" y="187">
                  04
                </text>
                <text x="390" y="49">
                  12
                </text>
                <text x="390" y="334">
                  00
                </text>
              </g>
            </>
          ) : (
            <>
              <path
                stroke="#94c9ba"
                strokeWidth="2"
                d="M56 350v-35q2-42 62-66l26-10q23-9 20-39 M224 200q0 32 21 39l28 10q58 20 61 66v35M128 133C112 12 279 12 261 133c-5 43-37 84-67 84s-61-41-66-84Z M151 129q8-6 17 0m47 0q8-6 17 0m-39 4-5 22h8m-20 21q17 12 33 0"
              />
              <path
                d="M294 142L361 167L337 248"
                stroke="#ffcc83"
                strokeDasharray="6 6"
                strokeWidth="2"
              />
            </>
          )}
        </g>
        <g transform={overview ? "translate(265 328) rotate(10) scale(1.03)" : pose(seconds)}>
          {showLines && (
            <g fill="none" strokeLinejoin="round" strokeLinecap="round">
              <path
                d="M0 0 -43 -31 -50 -110 -12 -121 23 -115 55 -98Z"
                fill="#80eac2"
                opacity=".08"
              />
              <g stroke="#42d8ac" strokeWidth="14" opacity=".11">
                {lines}
              </g>
              <g stroke="#72e4bd" strokeWidth="3.5">
                {lines}
              </g>
            </g>
          )}
          <g stroke="#0d413b" strokeWidth="2">
            {points}
          </g>
        </g>
      </svg>
      {children}
    </figure>
  );
}

export function HandOverview() {
  const [show, setShow] = useState(true);
  return (
    <HandDiagram showLines={show}>
      <div className="between tools">
        <span className="legend">Wrist &amp; fingertips</span>
        <Button className="btn" onClick={() => setShow(!show)}>
          {show ? "Hide" : "Show"} lines
        </Button>
      </div>
    </HandDiagram>
  );
}
