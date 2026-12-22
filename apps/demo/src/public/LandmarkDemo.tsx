import { useEffect, useState } from "react";
import { Button, Disclosure, Notice } from "../ui/Controls";
import { HandDiagram } from "./HandDiagram";
import { Icon, PageLink } from "./Links";

const duration = 6;
const steps = [
  { name: "Start", at: 0, description: "Bring your open hand up to your forehead." },
  { name: "Move", at: 3.1, description: "Move your hand outward, away from your face." },
  {
    name: "Finish",
    at: duration,
    description: "Lower your hand to rest. Pause before the next gesture.",
  },
] as const;

export function LandmarkDemo() {
  const [seconds, setSeconds] = useState(0);
  const [playing, setPlaying] = useState<false | { from: number }>(false);
  const [show, setShow] = useState(true);
  const step = seconds < 1.5 ? steps[0] : seconds < 4.8 ? steps[1] : steps[2];

  function seek(time: number) {
    setPlaying(false);
    setSeconds(time);
  }

  useEffect(() => {
    if (!playing) return;
    const start = performance.now() - playing.from * 1000;
    const timer = window.setInterval(() => {
      const elapsed = (performance.now() - start) / 1000;
      if (elapsed >= duration) seek(duration);
      else setSeconds(elapsed);
    }, 40);
    function pauseWhenHidden() {
      if (document.hidden) setPlaying(false);
    }
    document.addEventListener("visibilitychange", pauseWhenHidden);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", pauseWhenHidden);
    };
  }, [playing]);

  function toggle() {
    if (playing) {
      setPlaying(false);
      return;
    }
    const from = seconds >= duration ? 0 : seconds;
    setSeconds(from);
    setPlaying({ from });
  }

  return (
    <>
      <section className="duo page demo">
        <div>
          <div className="eyebrow">Interactive demo &nbsp; / &nbsp; 01</div>
          <h1 tabIndex={-1}>
            Trace <em>Hello.</em>
          </h1>
          <p className="lead">
            The study covers Hello, No, Please, Thank you and Yes. Play the illustration or choose a
            moment to inspect. The amber dots mark the wrist and fingertips.
          </p>
          <div className="steps" role="group" aria-label="Gesture step">
            {steps.map((item, i) => (
              <Button
                key={item.name}
                variant="choice"
                aria-pressed={step === item}
                aria-labelledby={"step-" + item.name}
                aria-describedby={"instruction-" + item.name}
                onClick={() => seek(item.at)}
              >
                <b aria-hidden="true">0{i + 1}</b>
                <span>
                  <strong id={"step-" + item.name}>{item.name}</strong>
                  <small id={"instruction-" + item.name}>{item.description}</small>
                </span>
              </Button>
            ))}
          </div>
          <p className="fine">Illustration only. No camera, recording or live predictions.</p>
          <Disclosure label="Playback transcript">
            0–1.5 seconds · The open hand starts near the forehead. 1.5–4.8 seconds · The wrist
            moves outward. 4.8–6 seconds · The hand lowers and stops.
          </Disclosure>
        </div>
        <div className="player">
          <HandDiagram seconds={seconds} showLines={show}>
            <div className="row tools">
              <Button
                className="solo"
                aria-label={playing ? "Pause illustration" : "Play illustration"}
                onClick={toggle}
              >
                <Icon name={playing ? "pause" : "play"} />
              </Button>
              <input
                type="range"
                min="0"
                max={duration}
                step="0.1"
                value={seconds.toFixed(1)}
                aria-label="Gesture position"
                aria-valuetext={seconds.toFixed(1) + " seconds · " + step.name}
                onChange={(event) => seek(event.currentTarget.valueAsNumber)}
              />
              <span className="ticks" aria-hidden="true">
                {seconds.toFixed(1)} / 6s
              </span>
            </div>
          </HandDiagram>
          <div className="row fine">
            <Button className="btn" onClick={() => seek(0)}>
              <Icon name="retry" />
              Restart
            </Button>
            <Button className="btn" onClick={() => setShow(!show)}>
              {show ? "Hide" : "Show"} lines
            </Button>
          </div>
          <Notice className="fine">
            <strong>{step.name}</strong> · {step.description}
          </Notice>
        </div>
      </section>
      <section className="band">
        <div className="page">
          <div>
            <h2 className="sub">What the model sees</h2>
            <p>
              A hand can keep its shape while the wrist moves. Measuring every point relative to the
              wrist can hide that motion.
            </p>
          </div>
          <div>
            <h2 className="sub">Try it yourself</h2>
            <p>
              Hide the lines and replay Hello. Can you follow the single amber dot below the
              fingers? It traces the wrist’s path.
            </p>
          </div>
          <div>
            <h2 className="sub">What can go wrong?</h2>
            <p>
              A model limited to five labels can guess one for unrelated movement. A high score for
              one guess cannot tell you how often the model is right.
            </p>
            <PageLink to="/research">Explore missed gestures</PageLink>
          </div>
        </div>
      </section>
    </>
  );
}
