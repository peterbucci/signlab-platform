const paths = {
  arrow: "M4 12h16m-6-6 6 6-6 6",
  back: "M20 12H4m6-6-6 6 6 6",
  out: "M6 18 18 6M6 6h12v12",
  plus: "M12 4v16M4 12h16",
  close: "M5 5l14 14M5 19 19 5",
  menu: "M3 6h18M3 12h18M3 18h18",
  more: "M5 12h.01M12 12h.01M19 12h.01",
  edit: "m4 16-1 5 5-1L20 8l-4-4L4 16zm10-10 4 4",
  copy: "M8 8h12v12H8zM16 8V4H4v12h4",
  check: "M4 12l5 5L20 6",
  home: "M3 10 12 3l9 7v11h-7v-7h-4v7H3Z",
  folder: "M3 5h7l2 3h9v12H3Z",
  db: "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  extract: "M4 8V4h4m8 0h4v4M4 16v4h4m8 0h4v-4M8 14l3-5 5 5M8 14h.1m8 0h.1",
  tune: "M4 7h5m4 0h7M4 17h9m4 0h3M9 5h4v4H9zM13 15h4v4h-4z",
  cube: "M12 2 3 7v10l9 5 9-5V7zm-9 5 9 5 9-5m-9 5v10",
  train: "M3 13h5l3-9 4 16 2-7h4",
  eval: "M9 5H5v16h14V5h-4M9 3h6v4H9zm-1 11 3 3 5-6",
  chart: "M4 4v16h17M9 16v-4m5 4V6m5 10V9",
  cam: "M3 6h12v12H3zm12 4 6-3v10l-6-3",
  time: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v5l3 2",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v6m0-10v.5",
  alertCircle: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7v6m0 4v.01",
  down: "M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4",
  chevronDown: "m6 9 6 6 6-6",
  up: "M12 15V3m-5 5 5-5 5 5M4 16v4h16v-4",
  branch: "M5 5h5v5H5zm9 9h5v5h-5zm-7-4v6h7",
  play: "M7 4v16l12-8z",
  pause: "M8 5v14m8-14v14",
  retry: "M4 10a8 8 0 1 1 0 5m0-11v6h6",
  list: "M4 6h2m4 0h10M4 12h2m4 0h10M4 18h2m4 0h10",
};
export type Glyph = keyof typeof paths;
export function Icon({ name, size = 18 }: { name: Glyph; size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.8"
    >
      <path d={paths[name]} />
    </svg>
  );
}
