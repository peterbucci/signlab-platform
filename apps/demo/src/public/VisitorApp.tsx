import { useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { LandmarkDemo } from "./LandmarkDemo";
import { About, Engineering, Overview, Studio } from "./Pages";
import { Research } from "./Research";
import { SourceLink } from "./Links";

function Navigation() {
  const [open, setOpen] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: Event) {
      if (event.target instanceof Node && !nav.current?.contains(event.target)) setOpen(false);
    }
    const compact = window.matchMedia?.("(max-width: 680px)");
    function close() {
      setOpen(false);
    }
    compact?.addEventListener("change", close);
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      compact?.removeEventListener("change", close);
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [open]);

  return (
    <nav
      aria-label="Main"

      ref={nav}
      onKeyDown={(event) => {
        if (event.key === "Escape" && open) {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <button
        ref={toggle}
        className="btn menu-toggle"
        type="button"
        aria-expanded={open}
        aria-controls="visitor-links"
        onClick={() => setOpen(!open)}
      >
        Menu
      </button>
      <div id="visitor-links" className={open ? "open" : ""}>
        <NavLink to="/" end>
          Overview
        </NavLink>
        <NavLink to="/studio">Studio</NavLink>
        <NavLink to="/demo">Demo</NavLink>
        <NavLink to="/engineering">Engineering</NavLink>
        <NavLink to="/research">Research</NavLink>
        <NavLink to="/about">About</NavLink>
      </div>
    </nav>
  );
}

export function VisitorApp() {
  const { key } = useLocation();
  const previousKey = useRef(key);
  const visitor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const current = visitor.current?.querySelector('nav a[aria-current="page"]');
    if (current) document.title = current.textContent + " · SignLab";
    if (previousKey.current === key) return;
    previousKey.current = key;
    visitor.current?.scrollIntoView?.();
    visitor.current?.querySelector("h1")?.focus({ preventScroll: true });
  }, [key]);

  return (
    <div className="visitor" ref={visitor}>
      <a
        className="skip"
        href="#content"
        onClick={(event) => {
          event.preventDefault();
          visitor.current?.querySelector("main")?.focus();
        }}
      >
        Skip to content
      </a>
      <header>
        <div className="between page">
          <Link className="brand" to="/" aria-label="SignLab home">
            <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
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
          <Navigation key={key} />
          <SourceLink>View source</SourceLink>
        </div>
      </header>
      <main id="content" tabIndex={-1}>
        <Routes>
          <Route path="/" element={<Overview />} />
          <Route path="/studio" element={<Studio />} />
          <Route path="/demo" element={<LandmarkDemo />} />
          <Route path="/example" element={<Navigate replace to="/demo" />} />
          <Route path="/engineering" element={<Engineering />} />
          <Route path="/research" element={<Research />} />
          <Route path="/about" element={<About />} />
          <Route path="*" element={<Navigate replace to="/" />} />
        </Routes>
      </main>
      <footer>
        <div className="between page">
          <span>SignLab · Peter Bucci</span>
          <span>Illustrated demo · Camera-free</span>
          <SourceLink>GitHub</SourceLink>
        </div>
      </footer>
    </div>
  );
}
