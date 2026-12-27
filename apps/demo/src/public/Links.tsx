import { Link } from "react-router-dom";

const paths = {
  arrow: "M4 12h16m-6-6 6 6-6 6",
  folder: "M3 5h7l2 3h9v12H3Z",
  db: "M4 6a8 3 0 1 0 16 0 8 3 0 1 0-16 0v12a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  tune: "M4 7h5m4 0h7M4 17h9m4 0h3M9 5h4v4H9zM13 15h4v4h-4z",
  chart: "M4 4v16h17M9 16v-4m5 4V6m5 10V9",
  cam: "M3 6h12v12H3zm12 4 6-3v10l-6-3",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v6m0-10v.5",
  branch: "M5 5h5v5H5zm9 9h5v5h-5zm-7-4v6h7",
  play: "M7 4v16l12-8z",
  pause: "M8 5v14m8-14v14",
  retry: "M4 10a8 8 0 1 1 0 5m0-11v6h6",
};

export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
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

export function PageLink({
  to,
  children,
  primary = false,
}: {
  to: string;
  children: string;
  primary?: boolean;
}) {
  return (
    <Link className={primary ? "btn primary" : "link"} to={to}>
      {children}
      <Icon name="arrow" />
    </Link>
  );
}

const repository = "https://github.com/peterbucci/signlab-platform";
const research = "https://github.com/peterbucci/signlab-research";

export function SourceLink({
  file,
  study,
  children,
}: {
  file?: string;
  study?: string;
  children: string;
}) {
  const href = study
    ? research + "/blob/main/" + study
    : file
      ? repository + "/blob/main/docs/" + file
      : repository;
  return (
    <a className="btn" href={href} target="_blank" rel="noopener noreferrer">
      {children} <span aria-hidden="true">↗</span>
    </a>
  );
}
