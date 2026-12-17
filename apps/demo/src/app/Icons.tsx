const paths = {
  menu: "M4 6h16M4 12h16M4 18h16",
  down: "m6 9 6 6 6-6",
  sessions:
    "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 8h18M3 16h18M9 3v5m6-5v5M9 16v5m6-5v5",
  camera: "M5 5h9q2 0 2 2v10q0 2-2 2H5q-2 0-2-2V7q0-2 2-2Zm11 5 5-3v10l-5-3",
  lock: "M7 10V7a5 5 0 0 1 10 0v3m-10 0h10q2 0 2 2v7q0 2-2 2H7q-2 0-2-2v-7q0-2 2-2Zm5 4v3",
  flip: "M12 3v2m0 3v2m0 4v2m0 3v2M8 5 3 9v6l5 4Zm8 0 5 4v6l-5 4Z",
  guide: "M12 6C9 4 5 4 2 5v14c3-1 7-1 10 1 3-2 7-2 10-1V5c-3-1-7-1-10 1Zm0 0v14",
  replay: "M4 10a8 8 0 1 1 1 7M4 4v6h6m1-1 5 3-5 3z",
  pulse: "M2 12h4l3-8 5 16 3-8h5",
  next: "m9 5 7 7-7 7",
  stop: "M6 5h12q1 0 1 1v12q0 1-1 1H6q-1 0-1-1V6q0-1 1-1Z",
  check: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-13 0 3 3 5-6",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill={name === "stop" ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

// A static illustration. Nothing is sampled from the camera before explicit consent.
export function HandMark() {
  return (
    <svg className="hand" viewBox="0 0 200 200" aria-hidden="true">
      <g
        fill="none"
        stroke="var(--hand-line, #aaa7ff)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path
          d="M96 175C76 171 73 159 59 144L31 109Q26 99 35 96Q42 94 50 102L66 115 54 52Q52 40 62 40Q70 40 72 50L82 89 79 32Q79 21 89 21Q98 21 98 32L101 86 108 38Q110 27 119 29Q128 31 126 43L121 92 136 62Q140 53 149 56Q157 60 153 70L141 110C137 135 144 157 125 174"
          fill="var(--hand-fill, #7770ff)"
          fillOpacity=".12"
        />
        <path
          opacity=".7"
          d="M35 103 58 122 78 136 107 166 130 107 111 99 90 97 73 103 107 166 90 97 89 62 89 30 M130 107 139 83 146 63 M107 166 111 99 114 68 117 38 M73 103 68 78 62 48"
        />
      </g>
      {[
        [35, 103],
        [58, 122],
        [78, 136],
        [107, 166],
        [73, 103],
        [68, 78],
        [62, 48],
        [90, 97],
        [89, 62],
        [89, 30],
        [111, 99],
        [114, 68],
        [117, 38],
        [130, 107],
        [139, 83],
        [146, 63],
      ].map(([x, y]) => (
        <circle
          key={String(x) + "-" + String(y)}
          cx={x}
          cy={y}
          r="3.6"
          stroke="var(--hand-dot, #837bff)"
          strokeWidth="1.3"
          fill="var(--hand-center, #e1dfff)"
        />
      ))}
    </svg>
  );
}
