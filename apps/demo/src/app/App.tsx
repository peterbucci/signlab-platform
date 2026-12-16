import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link, NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";

import { Replay } from "./Replay";
import { Sessions } from "./Sessions";
import { Demo } from "./Demo";
import { Accuracy } from "./Accuracy";
import { installedModels } from "../modelBundle/comparisonModels";
import { Icon } from "./Icons";
import { CameraHelp } from "./CameraHelp";

function LocalNavigation() {
  const { pathname } = useLocation();
  const evaluating = pathname === "/accuracy" || pathname === "/replay";
  const [open, setOpen] = useState<"menu" | "evaluation" | null>(null);
  const nav = useRef<HTMLElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const evaluation = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function outside(event: Event) {
      if (event.target instanceof Node && !nav.current?.contains(event.target)) setOpen(null);
    }
    function close() {
      setOpen(null);
    }
    const compact = window.matchMedia?.("(max-width: 900px)");
    compact?.addEventListener("change", close);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    return () => {
      compact?.removeEventListener("change", close);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
    };
  }, [open]);

  return (
    <header>
      <div className="wrap bar">
        <Link className="brand" to="/" aria-label="SignLab home">
          <svg width="36" height="36" viewBox="0 0 36 36" aria-hidden="true">
            <rect width="36" height="36" rx="11" fill="currentColor" />
            <path
              d="M8 18v4m5-10v14m5-19v16m5-12v13m5-9v4"
              stroke="white"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
          SignLab
        </Link>

        <nav
          className="ui-nav"
          aria-label="Main"
          ref={nav}
          onKeyDown={(event) => {
            if (event.key === "Escape" && open) {
              (open === "menu" ? menu : evaluation).current?.focus();
              setOpen(null);
            }
          }}
        >
          <button
            type="button"
            className="tool-toggle"
            ref={menu}
            aria-expanded={open === "menu"}
            aria-controls="local-tools"
            onClick={() => setOpen(open === "menu" ? null : "menu")}
          >
            <Icon name="menu" /> Menu
          </button>
          <div id="local-tools" className="local-tools" data-open={open === "menu"}>
            <span className="tool-category">Camera</span>
            <NavLink to="/" end>
              <Icon name="camera" /> Live Recognition
            </NavLink>
            <NavLink to="/sessions">
              <Icon name="sessions" /> Record &amp; Annotate
            </NavLink>
            {installedModels.length > 0 && (
              <div className="evaluation">
                <button
                  type="button"
                  className={evaluating ? "active" : undefined}
                  ref={evaluation}
                  aria-expanded={open === "evaluation"}
                  aria-controls="evaluation-tools"
                  onClick={() => setOpen(open === "evaluation" ? null : "evaluation")}
                >
                  <Icon name="pulse" /> Evaluation <Icon name="down" />
                </button>
                <span className="tool-category">Evaluation</span>
                <div id="evaluation-tools" data-open={open === "evaluation"}>
                  <NavLink to="/accuracy">
                    <Icon name="pulse" /> Guided Recognition Test
                  </NavLink>
                  <NavLink to="/replay">
                    <Icon name="replay" /> Re-evaluate Saved Attempts
                  </NavLink>
                </div>
              </div>
            )}
          </div>
        </nav>
        <span className="privacy">
          <Icon name="lock" /> On device
        </span>
      </div>
    </header>
  );
}

export function App() {
  const { key } = useLocation();
  const previousKey = useRef(key);
  // Handle links and history navigation alike. A route change closes the
  // disclosure without remounting the camera when only its settings change.
  useLayoutEffect(() => {
    const title = document.querySelector("main h1");
    if (title instanceof HTMLElement) {
      document.title = title.textContent + " · SignLab";
      title.tabIndex = -1;
      if (previousKey.current === key) return;
      previousKey.current = key;
      title.focus({ preventScroll: true });
      document.documentElement.scrollTop = 0;
    }
  }, [key]);
  return (
    <>
      <LocalNavigation key={key} />
      <Routes>
        <Route path="/" element={<Demo />} />
        {installedModels.length > 0 && <Route path="/accuracy" element={<Accuracy />} />}
        {installedModels.length > 0 && <Route path="/replay" element={<Replay />} />}
        <Route path="/sessions" element={<Sessions />} />
        <Route path="/guide" element={<CameraHelp />} />
        <Route path="*" element={<Navigate replace to="/" />} />
      </Routes>
    </>
  );
}
