import { Link, NavLink, Navigate, Route, Routes } from "react-router-dom";

import { Replay } from "./Replay";
import { Sessions } from "./Sessions";
import { Demo } from "./Demo";
import { Accuracy } from "./Accuracy";
import { installedModels } from "../modelBundle/comparisonModels";
import { Icon } from "./Icons";

function Guide() {
  return (
    <main className="guide">
      <h1>Camera guide</h1>
      <p className="intro">Try one gesture at a time in a well-lit space.</p>
      <ol>
        <li>
          <h2>Check the mode</h2>
          <p>
            Recognition needs an original desktop model and the hand tracker. In preview mode you
            can check your framing. Launch the local demo with <code>npm run demo</code> from{" "}
            <code>apps/demo</code> after setting up the assets.
          </p>
        </li>
        <li>
          <h2>Frame your signing hand</h2>
          <p>
            Start the camera and allow video access. Keep one hand in view throughout the gesture,
            including your wrist and fingertips. Mirror flips your view only.
          </p>
        </li>
        <li>
          <h2>Try a gesture</h2>
          <p>
            Choose a prompt on the demo page. Start from rest, make the gesture and return to rest.
            Hold still briefly so the tracker can finish each gesture.
          </p>
        </li>
        <li>
          <h2>Read the result</h2>
          <p>
            Each model picks one of five gestures, even when the score is low. Unrelated movements
            can trigger predictions. To compare the same movement across models, stop the camera,
            check <strong>Compare on the same gesture</strong> and start again.
          </p>
        </li>
        {installedModels.length > 0 && (
          <li>
            <h2>Compare accuracy</h2>
            <p>
              Open <Link to="/accuracy">Accuracy</Link> to try 50 guided signs and 10 no-sign
              checks. Start the camera, then choose <strong>Begin test</strong>. Uncheck{" "}
              <strong>Advance automatically</strong> to pause after the current prompt. When paused,
              choose <strong>Continue</strong> for one more prompt or check the box to resume
              automatic pacing. Use <strong>Current sign</strong> to see the first prediction each
              model scored for this prompt.
            </p>
            <p>
              To test a different start or end, enable gesture review. Choose{" "}
              <strong>Hide predictions until review</strong> before starting to mark the range
              without seeing the guesses. Use the frame slider, set both markers, then compare the
              clips. Choose <strong>Save and compare</strong> before revealing each sign. On the
              results screen, <strong>Recognition analysis</strong> compares the same attempts
              across models and highlights recovered misses. Use <strong>Download analysis</strong>{" "}
              to keep the totals without saving hand coordinates.
            </p>
            <p>
              Open <Link to="/replay">Replay</Link> to compare models using a saved diagnostic file.
            </p>
          </li>
        )}
      </ol>
      <p>
        Demo and Accuracy save no video. Diagnostic downloads include private hand coordinates. Use{" "}
        <Link to="/sessions">Sessions</Link> to record and annotate approved local footage. Leaving
        the demo or hiding the tab stops the camera.
      </p>
      <Link className="primary" to="/">
        <Icon name="camera" /> Back to demo
      </Link>
    </main>
  );
}

export function App() {
  return (
    <>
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
          <nav aria-label="Main">
            <NavLink to="/" end>
              <Icon name="camera" />
              Demo
            </NavLink>
            {installedModels.length > 0 && (
              <NavLink to="/accuracy">
                <Icon name="pulse" />
                Accuracy
              </NavLink>
            )}
            {installedModels.length > 0 && (
              <NavLink to="/replay">
                <Icon name="replay" />
                Replay
              </NavLink>
            )}
            <NavLink to="/sessions">
              <Icon name="sessions" />
              Sessions
            </NavLink>
            <NavLink to="/guide">
              <Icon name="guide" />
              Guide
            </NavLink>
          </nav>
          <span className="privacy">
            <Icon name="lock" />
            On device
          </span>
        </div>
      </header>
      <Routes>
        <Route path="/" element={<Demo />} />
        {installedModels.length > 0 && <Route path="/accuracy" element={<Accuracy />} />}
        {installedModels.length > 0 && <Route path="/replay" element={<Replay />} />}
        <Route path="/sessions" element={<Sessions />} />
        <Route path="/guide" element={<Guide />} />
        <Route path="*" element={<Navigate replace to="/" />} />
      </Routes>
    </>
  );
}
