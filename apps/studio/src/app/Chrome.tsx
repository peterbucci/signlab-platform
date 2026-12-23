import { useEffect, useState, useRef, Fragment } from "react";
import { Icon, type Glyph } from "./Icon";
import type { Study } from "../features/research/records";

const groups: [string, [string, string, Glyph][]][] = [
  [
    "Workspace",
    [
      ["experiments", "Experiments", "folder"],
      ["jobs", "Jobs & lineage", "time"],
      ["compare", "Compare", "chart"],
    ],
  ],
  [
    "Resources",
    [
      ["datasets", "Datasets", "db"],
      ["library", "Model registry", "cube"],
      ["camera", "Camera lab", "cam"],
    ],
  ],
  [
    "Reference",
    [
      ["results", "Research · #100", "list"],
      ["plans", "Feature plans", "tune"],
    ],
  ],
];

export function Chrome({
  route,
  items,
  current,
  create,
  status,
}: {
  route: string;
  items?: Study[];
  current?: Study;
  create?: () => void;
  status?: string;
}) {
  const [open, toggle] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const hide = useRef<HTMLButtonElement>(null);
  const close = () => {
    toggle(false);
  };
  useEffect(() => {
    if (!open) return;
    const trigger = menu.current;
    const viewport = matchMedia("(max-width:840px)");
    const resize = () => toggle(false);
    viewport.addEventListener("change", resize);
    hide.current?.focus();
    const elements = document.querySelectorAll<HTMLElement>(".shell > :not(#side,#veil)");
    elements.forEach((el) => (el.inert = true));
    return () => {
      elements.forEach((el) => (el.inert = false));
      viewport.removeEventListener("change", resize);
      trigger?.focus();
    };
  }, [open]);
  return (
    <>
      <nav aria-label="Shortcuts">
        <a
          className="skip"
          href="#workspace"
          onClick={(e) => {
            e.preventDefault();
            const el = document.querySelector(".shell > main, .shell > div:not([hidden]) > main");
            if (el instanceof HTMLElement) {
              el.tabIndex = -1;
              el.focus();
            }
          }}
        >
          Skip to workspace
        </a>
      </nav>
      <div id="veil" hidden={!open} onClick={close} />
      <aside
        id="side"
        className={open ? "open" : ""}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
        }}
      >
        <div className="between">
          <a href="#experiments" className="brand" onClick={() => toggle(false)}>
            <svg width="38" height="38" viewBox="0 0 36 36" aria-hidden="true">
              <rect width="36" height="36" rx="11" fill="currentColor" />
              <path
                d="M8 18v4m5-10v14m5-19v16m5-12v13m5-9v4"
                stroke="white"
                strokeWidth="3"
                strokeLinecap="round"
              />
            </svg>
            SignLab<span>Studio</span>
          </a>
          <button className="solo" id="hide" ref={hide} aria-label="Close menu" onClick={close}>
            <Icon name="close" />
          </button>
        </div>
        <nav id="nav" aria-label="Studio">
          {groups.map(([title, links]) => (
            <Fragment key={title}>
              <span className="eyebrow">{title}</span>
              {links.map(([key, name, icon]) => (
                <a
                  href={"#" + key}
                  key={key}
                  onClick={() => toggle(false)}
                  aria-current={route === "#" + key ? "page" : undefined}
                >
                  <Icon name={icon} />
                  {name}
                </a>
              ))}
            </Fragment>
          ))}
        </nav>
      </aside>
      <header className="topbar between">
        <div className="vrow">
          <button
            className="solo"
            id="mobile"
            ref={menu}
            aria-label="Open menu"
            aria-controls="side"
            aria-expanded={open}
            onClick={() => toggle(true)}
          >
            <Icon name="menu" />
          </button>
          {items?.length ? (
            <>
              <span className="desktop muted">Experiment</span>
              <select
                id="pick"
                aria-label="Current experiment"
                value={current?.experiment_id ?? ""}
                onChange={(e) => (location.hash = "#experiments/" + e.target.value)}
              >
                <option disabled value="">
                  Choose experiment
                </option>
                {items.map((i) => (
                  <option key={i.id} value={i.experiment_id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <a href="#experiments" className="backHome">
              <span className="desktop">Experiment workspace</span>
              <span className="handheld">SignLab Studio</span>
            </a>
          )}
          {create ? (
            <button className="solo" aria-label="Create a new experiment" onClick={create}>
              <Icon name="plus" />
            </button>
          ) : (
            <a className="solo" aria-label="Create a new experiment" href="#experiments/new">
              <Icon name="plus" />
            </a>
          )}
        </div>
        <div className="vrow">
          <span className={"pill " + (status ? "warn" : "good")}>{status ?? "Private"}</span>
          <a className="btn desktop" href="#jobs">
            <Icon name="time" />
            View jobs
          </a>
        </div>
      </header>
      <div id="workspace" tabIndex={-1} />
    </>
  );
}

const cameraModes = [
  [
    "Live recognition",
    "/",
    "Use the live view with a supported local model. Grant camera permission only in the recognition app.",
  ],
  [
    "Accuracy test",
    "/#/accuracy",
    "Run prompted trials with an installed browser model. Accuracy testing is unavailable without one.",
  ],
  [
    "Record & annotate",
    "/#/sessions",
    "Manage recordings and annotations locally. Studio does not import recordings automatically.",
  ],
  [
    "Saved attempts",
    "/#/replay",
    "Review compatible saved files in Replay. Replay requires an installed browser model.",
  ],
] as const;
export function Camera() {
  const [index, select] = useState(0);
  const [title, path, detail] = cameraModes[index] ?? cameraModes[0];
  return (
    <main>
      <div className="heading">
        <div className="eyebrow">Camera lab / Local tools</div>
        <h1>{title}</h1>
        <p className="lead">
          Camera tools run separately on this computer. Start the recognition app on port 4176.
        </p>
      </div>
      <div className="menuTabs">
        {cameraModes.map(([name], i) => (
          <button key={name} aria-pressed={i === index} onClick={() => select(i)}>
            {name}
          </button>
        ))}
      </div>
      <div className="box cSetup between">
        <div>
          <div className="eyebrow">Browser compatibility</div>
          <p>Private Studio checkpoints cannot be sent to the camera yet.</p>
        </div>
        <a className="btn" href="#library">
          Model registry
        </a>
      </div>
      <div className="cols space">
        <div className="box dark stack">
          <div className="eyebrow">Separate application</div>
          <h2>{title}</h2>
          <p>{detail}</p>
          <div className="vrow">
            <a
              className="btn"
              href={"http://127.0.0.1:4176" + path}
              target="_blank"
              rel="noreferrer"
            >
              {index === 0 ? "Local recognition" : title} ↗
            </a>
          </div>
        </div>
        <div className="box stack">
          <h2>Camera sessions</h2>
          <p>
            Session accuracy stays separate from training validation and independent evaluation.
            Opening this page does not start a camera or record data.
          </p>
          <a href="http://127.0.0.1:4176/#/guide" target="_blank" rel="noreferrer">
            Camera guide ↗
          </a>
        </div>
      </div>
    </main>
  );
}
