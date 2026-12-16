import { useEffect, useRef, useState } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation } from "react-router-dom";
import { Button, Notice } from "../ui/Controls";
import { HandDiagram } from "./HandDiagram";

const repository = "https://github.com/peterbucci/signlab-platform";

function Navigation() {
  const [open, setOpen] = useState(false);
  const nav = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: Event) {
      if (event.target instanceof Node && !nav.current?.contains(event.target)) setOpen(false);
    }
    const compact = window.matchMedia?.("(max-width: 47.5rem)");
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
      className="ui-nav"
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
        className="menu-toggle"
        type="button"
        aria-expanded={open}
        aria-controls="visitor-links"
        onClick={() => setOpen(!open)}
      >
        Menu
      </button>
      <div id="visitor-links">
        <NavLink to="/" end>
          Live Demo
        </NavLink>
        <NavLink to="/example">Explore</NavLink>
        <NavLink to="/research">Research</NavLink>
        <NavLink to="/about">About</NavLink>
      </div>
    </nav>
  );
}

const steps = [
  ["Start", "Bring your open hand up to your forehead."],
  ["Move", "Move your hand outward and watch the path of your fingertips."],
  ["Finish", "Lower your hand to rest. Pause before the next gesture."],
] as const;

function Home() {
  return (
    <main>
      <section>
        <p className="eyebrow">Gesture recognition</p>
        <h1 tabIndex={-1}>
          Five gestures.
          <br />
          <em>One hand.</em>
        </h1>
        <p className="intro">See how 21 points trace the movement of a hand signing Hello.</p>
        <Link className="ui-action ui-primary action" to="/example">
          Try an example <span aria-hidden="true">→</span>
        </Link>
        <p className="note">Illustrated example · No camera or live predictions</p>
      </section>
      <HandDiagram />
    </main>
  );
}

function Example() {
  const [step, setStep] = useState(0);
  return (
    <main className="example">
      <section className="example-intro">
        <div className="example-title">
          <h1 tabIndex={-1}>Hello</h1>
          <Link className="back" to="/">
            <span aria-hidden="true">←</span> Overview
          </Link>
        </div>
        <p className="intro">Choose a step to see how the 21 points move.</p>
      </section>
      <HandDiagram step={step} />
      <section className="instructions">
        <div className="steps" role="group" aria-label="Gesture step">
          {steps.map(([name], index) => (
            <Button
              key={name}
              variant="choice"
              aria-pressed={step === index}
              onClick={() => setStep(index)}
            >
              {name}
            </Button>
          ))}
        </div>
        <Notice tone="info" className="explanation">
          {steps[step]?.[1]}
        </Notice>
      </section>
    </main>
  );
}

function Research() {
  return (
    <main className="reading">
      <section>
        <p className="eyebrow">Research</p>
        <h1 tabIndex={-1}>Why does a gesture get missed?</h1>
        <p className="intro">
          Imagine signing Hello and then Yes. If the system is still processing Hello, it can miss
          the start of Yes. How can we tell where things went wrong?
        </p>
        <a
          className="ui-action ui-primary action"
          href={repository + "/blob/main/docs/PERFORMANCE.md"}
        >
          Read the test protocol <span aria-hidden="true">↗</span>
        </a>
      </section>
      <section className="details">
        <h2>What we test</h2>
        <dl>
          <dt>Timing</dt>
          <dd>Check which frames reached the hand tracker and how long a result took to appear.</dd>
          <dt>Gesture boundaries</dt>
          <dd>Compare the automatic start and end points with the movement a person marked.</dd>
          <dt>Prediction</dt>
          <dd>
            Give each model the same movement. Scores on saved examples alone cannot tell us how
            well the system will recognize a new signer’s gestures live.
          </dd>
        </dl>
      </section>
    </main>
  );
}

function About() {
  return (
    <main className="reading">
      <section>
        <p className="eyebrow">About</p>
        <h1 tabIndex={-1}>About SignLab</h1>
        <p className="intro">
          SignLab studies five individual gestures made with one hand. It cannot translate a signed
          conversation.
        </p>
        <div className="actions">
          <Link className="ui-action ui-primary" to="/">
            Back to demo <span aria-hidden="true">→</span>
          </Link>
          <a className="ui-action ui-secondary" href={repository}>
            View source <span aria-hidden="true">↗</span>
          </a>
        </div>
      </section>
      <section className="details">
        <h2>How it works</h2>
        <dl>
          <dt>On this site</dt>
          <dd>
            The Hello example uses drawings. It never opens your camera or makes a prediction.
          </dd>
          <dt>In the local app</dt>
          <dd>
            A hand tracker finds 21 points in each frame. A detector groups the frames into a
            gesture, then a model predicts a label. The video stays on the device.
          </dd>
          <dt>Where it can fail</dt>
          <dd>
            The model chooses from five labels. Even an unrelated movement can trigger a guess.
          </dd>
        </dl>
      </section>
    </main>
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
      <header>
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
      </header>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/example" element={<Example />} />
        <Route path="/research" element={<Research />} />
        <Route path="/about" element={<About />} />
        <Route path="*" element={<Navigate replace to="/" />} />
      </Routes>
      <footer>
        <span className="eyebrow">Study vocabulary</span>
        <ul>
          {["Hello", "No", "Please", "Thank you", "Yes"].map((word) => (
            <li key={word}>{word}</li>
          ))}
        </ul>
      </footer>
    </div>
  );
}
