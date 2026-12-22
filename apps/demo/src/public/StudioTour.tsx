import { useState } from "react";
import { Button, Notice } from "../ui/Controls";
import { Icon } from "./Links";

const chapters = [
  {
    title: "Select the data",
    icon: "db",
    sample: "Dataset · v3",
    rows: ["Source manifest", "Signer groups", "Landmark permissions"],
    description:
      "Choose a dataset version. Check that you can derive features from the clips and that each signer belongs to only one split.",
  },
  {
    title: "Configure a run",
    icon: "tune",
    sample: "Wrist motion study",
    rows: ["Input · Image wrist path", "Classifier · Mamba", "Seeds · 42, 43, 44"],
    description:
      "Choose what the model sees and how it trains. Each seed starts a separate run within the same experiment.",
  },
  {
    title: "Compare evidence",
    icon: "chart",
    sample: "Evidence review",
    rows: ["Validation · Shared clips", "Independent test · Sealed", "Live session · Unmeasured"],
    description:
      "Compare models on the same clips. Keep validation scores separate from independent tests and live sessions.",
  },
  {
    title: "Check the camera",
    icon: "cam",
    sample: "Camera lab",
    rows: ["Private bundle · Example", "Recognition · Ready", "Recording · Off"],
    description:
      "In the proposed private workspace, select an approved model for a camera test. Recording and saving landmarks require separate choices.",
  },
] as const;

export function StudioTour() {
  const [part, setPart] = useState(0);
  const chapter = chapters[part] ?? chapters[0];
  const last = part === chapters.length - 1;
  return (
    <section className="tour-band" aria-labelledby="tour-title">
      <div className="page tour">
        <div>
          <div className="eyebrow">Studio walkthrough &nbsp; / &nbsp; Video planned</div>
          <h2 id="tour-title">
            Inside <em>SignLab Studio.</em>
          </h2>
          <p>
            Preview the proposed workflow, from a versioned dataset to a private camera test. These
            four illustrated chapters will guide the Studio video.
          </p>
          <div className="chaps" role="group" aria-label="Walkthrough chapters">
            {chapters.map(({ title }, i) => (
              <Button
                key={title}
                variant="choice"
                aria-pressed={i === part}
                onClick={() => setPart(i)}
              >
                <span aria-hidden="true">0{i + 1}</span> {title}
              </Button>
            ))}
          </div>
        </div>
        <div className="poster">
          <div className="between">
            <span className="eyebrow">Interactive storyboard</span>
            <span>0{part + 1} / 04</span>
          </div>
          <Notice>
            <div className="mock">
              <div className="row">
                <Icon name={chapter.icon} size={24} />
                <strong>{chapter.sample}</strong>
              </div>
              {chapter.rows.map((line, i) => (
                <div key={line} className="between">
                  {line}
                  <Icon name={i === 0 ? "folder" : i === 1 ? "branch" : "info"} size={16} />
                </div>
              ))}
            </div>
            <p>{chapter.description}</p>
          </Notice>
          <div className="between">
            <div className="tracks" aria-hidden="true">
              {chapters.map(({ title }, i) => (
                <i key={title} className={part === i ? "lit" : undefined} />
              ))}
            </div>
            <Button className="btn" onClick={() => setPart(last ? 0 : part + 1)}>
              {last ? "Start over" : "Next chapter"}
              <Icon name={last ? "retry" : "arrow"} />
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
