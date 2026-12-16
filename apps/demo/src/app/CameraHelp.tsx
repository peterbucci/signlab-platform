import { Link } from "react-router-dom";
import { Icon } from "./Icons";

export function CameraHelp() {
  return (
    <main className="guide">
      <h1>Camera Help</h1>
      <p className="intro">
        Try one gesture at a time. Start with Hello if you’re unsure where to begin.
      </p>
      <ol>
        <li>
          <h2>Check the mode</h2>
          <p>
            <strong>Preview only</strong> lets you check the picture. Predictions need a verified
            local model and hand tracker. Look for <strong>Recognition</strong> before testing a
            gesture.
          </p>
        </li>
        <li>
          <h2>Frame one hand</h2>
          <p>
            Choose <strong>Start camera</strong> and allow video access. Face a light and keep your
            wrist and fingertips in view. Mirror only flips the preview.
          </p>
        </li>
        <li>
          <h2>Rest, sign, then rest again</h2>
          <p>
            Choose a prompt to see instructions. It guides you without telling the model what to
            predict. Start with your hand still, make the movement and pause briefly before the next
            gesture.
          </p>
        </li>
        <li>
          <h2>Check the prediction</h2>
          <p>
            The model chooses among five gestures. Even unrelated motion can trigger a high score.
            To compare models on the same movement, stop the camera and open{" "}
            <strong>Model settings</strong>.
          </p>
        </li>
      </ol>
      <h2>Having trouble?</h2>
      <details>
        <summary>My camera won’t start</summary>
        <p>
          Check camera permission for this site, close other apps using the camera and try Start
          camera again. If the wrong camera opens, choose another device under the preview.
        </p>
      </details>
      <details>
        <summary>My gesture was missed or counted twice</summary>
        <p>
          Move back until the whole movement fits in the picture. Keep your other hand out of view
          and pause between gestures. If tracking slows, close busy tabs and repeat the sign.
        </p>
      </details>
      <details>
        <summary>What gets saved?</summary>
        <p>
          Live recognition and guided tests process video on this device without saving it. Leaving
          the camera view or hiding the tab stops the camera. Optional diagnostic downloads contain
          private hand coordinates. Only <Link to="/sessions">Record &amp; Annotate</Link> records
          video to a folder you choose.
        </p>
      </details>
      <Link className="primary" to="/">
        <Icon name="camera" /> Back to Live Recognition
      </Link>
    </main>
  );
}
