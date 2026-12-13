import { Link, NavLink, Navigate, Route, Routes } from "react-router-dom";

import { Demo } from "./Demo";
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
            Recognition needs a verified development model and both tracking files. In preview mode
            you can check your framing, but you won’t get predictions. Launch the local demo with{" "}
            <code>npm run demo</code> from <code>apps/demo</code> after setting up the assets.
          </p>
        </li>
        <li>
          <h2>Frame your hands</h2>
          <p>
            Start the camera and allow video access. Sit far enough back to show your face,
            shoulders and both hands. Mirror flips your view only.
          </p>
        </li>
        <li>
          <h2>Try a gesture</h2>
          <p>
            Choose a prompt on the demo page. Start from rest, make the gesture and return to rest.
            Pause between attempts. The model can report other motion or decline to guess.
          </p>
        </li>
        <li>
          <h2>Read the result</h2>
          <p>
            The score describes the model’s prediction. It does not measure how well you signed.
            This research demo recognizes five isolated gestures and can make mistakes.
          </p>
        </li>
      </ol>
      <p>
        Frames and landmarks stay in this tab. Only verified model assets may be cached. Leaving the
        demo or hiding the tab stops the camera.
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
        <Route path="/guide" element={<Guide />} />
        <Route path="*" element={<Navigate replace to="/" />} />
      </Routes>
    </>
  );
}
