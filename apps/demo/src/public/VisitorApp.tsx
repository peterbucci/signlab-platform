import { useState } from "react";
import { Link, Navigate, Route, Routes } from "react-router-dom";
import { HandDiagram } from "./HandDiagram";

const steps = [
  ["Start", "Bring your open hand up to your forehead."],
  ["Move", "Move your hand outward. Watch the path of your fingertips as your palm turns."],
  ["Finish", "Lower your hand to rest. The pause helps separate this gesture from the next one."],
] as const;

function Home() {
  return (
    <main>
      <section>
        <p className="eyebrow">Gesture recognition</p>
        <h1>
          Five gestures.
          <br />
          <em>One hand.</em>
        </h1>
        <p className="intro">
          SignLab follows 21 points on your hand to study how movement distinguishes one gesture
          from another.
        </p>
        <Link className="action" to="/example">
          Try an example <span aria-hidden="true">→</span>
        </Link>
        <p className="note">Illustrated walkthrough · No camera needed</p>
      </section>
      <HandDiagram />
    </main>
  );
}

function Example() {
  const [step, setStep] = useState(0);
  return (
    <main>
      <section>
        <Link className="back" to="/">
          ← Overview
        </Link>
        <h1>Hello</h1>
        <p className="intro">
          Follow the movement in three steps. The dots show where a hand tracker would look.
        </p>
        <div className="steps" role="group" aria-label="Gesture step">
          {steps.map(([name], index) => (
            <button key={name} aria-pressed={step === index} onClick={() => setStep(index)}>
              {name}
            </button>
          ))}
        </div>
        <p className="explanation" role="status">
          {steps[step]?.[1]}
        </p>
      </section>
      <HandDiagram step={step} />
    </main>
  );
}

export function VisitorApp() {
  return (
    <div className="visitor">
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
        <a className="source" href="https://github.com/peterbucci/signlab-platform">
          View source <span aria-hidden="true">↗</span>
        </a>
      </header>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/example" element={<Example />} />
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
