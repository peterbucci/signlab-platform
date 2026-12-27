import { useEffect, useState, useRef, Fragment } from "react";
import { Icon, type Glyph } from "./Icon";
import { StudioMark } from "./StudioMark";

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
      ["plans", "Feature plans", "tune"],
    ],
  ],
];

export function Chrome({ route }: { route: string }) {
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
            <StudioMark />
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
      <div id="workspace" tabIndex={-1} />
    </>
  );
}

export { Camera } from "./Camera";
