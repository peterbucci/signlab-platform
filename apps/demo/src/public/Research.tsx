import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, Disclosure } from "../ui/Controls";
import { PageLink, SourceLink } from "./Links";
import { StudyChart } from "./StudyChart";
import { classifiers, clips, compare, percent, seeds, type Cohort } from "./study";

function RunDetails({ fixed, cohort }: { fixed: string; cohort: Cohort }) {
  const rows = compare(fixed, cohort);
  return (
    <section className="study-details" aria-label="Run details">
      <div className="eyebrow">Study 100 &nbsp; / &nbsp; Development validation</div>
      <h2>How much did the runs vary?</h2>
      <p>
        Each seed starts a fresh training run. All three runs use the same {clips(cohort)}{" "}
        validation clips. The ± value is the sample standard deviation across seeds in percentage
        points. It does not estimate uncertainty for new signers.
      </p>
      <div className="run-grid">
        {rows.map((row) => (
          <section className="card" key={row.label}>
            <span className="eyebrow">{fixed}</span>
            <h3 className="sub">{row.label}</h3>
            <p className="mean">
              {percent(row.mean)} <small>± {(100 * row.sd).toFixed(2)} pp</small>
            </p>
            <p>
              {row.total.toLocaleString("en-US")} correct in{" "}
              {(clips(cohort) * seeds.length).toLocaleString("en-US")} attempts · {row.missing}{" "}
              missing inputs
            </p>
            <dl>
              {row.scores.map((value, i) => (
                <div key={seeds[i]}>
                  <dt>Seed {seeds[i]}</dt>
                  <dd>{percent(value)}</dd>
                </div>
              ))}
            </dl>
            <dl>
              <div>
                <dt>Parameters</dt>
                <dd>{row.parameters.toLocaleString("en-US")}</dd>
              </div>
              <div>
                <dt>Checkpoint</dt>
                <dd>{row.kib} KiB</dd>
              </div>
              <div>
                <dt>CPU median</dt>
                <dd>{row.median.toFixed(2)} ms</dd>
              </div>
              <div>
                <dt>CPU p95</dt>
                <dd>{row.p95.toFixed(2)} ms</dd>
              </div>
              <div>
                <dt>Timed calls</dt>
                <dd>{row.calls.toLocaleString("en-US")}</dd>
              </div>
            </dl>
          </section>
        ))}
      </div>
      <p>
        <strong>Model time only.</strong> Each call scores one clip on a warmed CPU. Timings cover
        all supported validation clips across three seeds, so they stay fixed when you switch
        cohorts. Tracking, preprocessing and browser overhead are excluded.
      </p>
      <Disclosure label="Timing and size measurements">
        <p>
          Runs shared a Windows x64 Intel Core i9-14900HX with two compute threads per process and
          three input plans running concurrently. TensorFlow 2.21.0 and Keras 3.13.2 handled
          inference. Machine load varied. The 95th percentile describes the slower end of these
          calls. Size is the largest Keras checkpoint across seeds, including optimizer state.
        </p>
      </Disclosure>
    </section>
  );
}

function Evidence() {
  return (
    <>
      <section className="study-note">
        <h2 className="sub">Why test Mamba next?</h2>
        <p>
          On matched clips, both Mamba wrist paths reached 97.79%. The image path needs only the
          hand tracker and covers every clip. Its lead over CNN + Transformer on the same input was
          just two correct answers across 2,079 attempts. Leaving out one of the eight validation
          signers could reverse the ranking.
        </p>
        <p>
          The next experiment is to measure the image-path model in a browser against the faster
          Dense hand-only reference. The existing local recognizer stays unchanged.
        </p>
      </section>
      <section className="study-note">
        <h2 className="sub">What did the models learn from?</h2>
        <p>
          The five-sign selection from PopSign ASL v1.0 contains 3,904 clips of Hello, No, Please,
          Thank you and Yes. Training and validation used separate groups of 31 and eight signers.
          Session boundaries are unknown. Automatic quality filters can exclude signing variants.
        </p>
        <p>
          Of 2,488 training clips, 13 lacked usable shoulder data. Every model trained on the
          remaining 2,475. The same matched validation set guided early stopping and checkpoint
          selection, which can make the reported scores optimistic.
        </p>
        <Disclosure label="Models, inputs and earlier experiments">
          <p>
            Dense + Attention learns frame features and weights important moments. Mamba carries a
            selective state through time. CNN + Transformer combines local motion patterns with
            attention across the sequence.
          </p>
          <p>
            The earlier architecture study screened seven classifiers on the hand alone. The feature
            study kept Dense fixed. This comparison retrained all nine combinations under one
            protocol. The Dense repeats reproduce the earlier feature study and add no independent
            evidence.
          </p>
          <div className="row fine">
            <SourceLink file="research/classifiers-results.md">Architecture study</SourceLink>
            <SourceLink file="research/landmarks-results.md">Feature study</SourceLink>
          </div>
        </Disclosure>
        <p>
          Dataset by Georgia Institute of Technology and Deaf Professional Arts Network (CC BY 4.0).
          SignLab filtered clips and derived landmarks.{" "}
          <SourceLink file="research/popsign-dataset.md">Selection and credit</SourceLink>
        </p>
      </section>
      <section className="study-note">
        <h2 className="sub">What remains unproven?</h2>
        <dl className="evidence">
          <dt>Historical archive</dt>
          <dd>
            464 records share a repeatedly inspected split. 457 succeeded, six failed and one was
            marked running. The archive’s “mamba” label referred to a dense model. These records are
            excluded from this comparison.
          </dd>
          <dt>Development validation</dt>
          <dd>
            All 27 fits finished. Each clip contains one known gesture. A missing input counts as a
            miss. Guided camera checks use different conditions and are excluded.
          </dd>
          <dt>Independent evaluation · Unavailable</dt>
          <dd>
            The 722 provider test clips stayed sealed. These validation results cannot establish
            accuracy on new signers.
          </dd>
          <dt>Live recognition · Unmeasured in this study</dt>
          <dd>
            Live accuracy, false triggers, missed gestures and end-to-end delay need separate
            measurements. A camera must also track the hand and detect where one gesture ends and
            another begins.
          </dd>
        </dl>
      </section>
      <section className="study-note">
        <h2 className="sub">Why does a gesture get missed?</h2>
        <p>
          When someone signs Hello and then Yes, processing the first gesture can hide the start of
          the second. Check which frames reached the tracker and compare the detected boundaries
          with the marked movement before judging the classifier.
        </p>
        <div className="row fine">
          <SourceLink file="research/classifiers-by-inputs-results.md">Read the study</SourceLink>
          <SourceLink file="research/classifiers-by-inputs-protocol.md">Study protocol</SourceLink>
          <SourceLink file="reference/performance.md">Read the test protocol</SourceLink>
        </div>
        <div className="row fine">
          <PageLink to="/demo">Trace Hello</PageLink>
          <PageLink to="/engineering">Engineering</PageLink>
          <PageLink to="/studio">Studio walkthrough</PageLink>
          <PageLink to="/about">About SignLab</PageLink>
        </div>
      </section>
    </>
  );
}

export function Research() {
  const [query] = useSearchParams();
  const requested = query.get("model");
  const [fixed, setFixed] = useState(
    requested && classifiers.includes(requested) ? requested : "Mamba",
  );
  const [cohort, setCohort] = useState<Cohort>("matched");
  const matched = cohort === "matched";
  return (
    <div className="page info study">
      <section className="pagehead">
        <div className="eyebrow">Research &nbsp; / &nbsp; Models × inputs</div>
        <h1 tabIndex={-1}>
          Does wrist motion <em>help?</em>
        </h1>
        <p className="lead">
          Across 27 training runs on five isolated signs, adding the wrist’s path through the image
          improved mean validation accuracy by 1.15 to 1.59 percentage points on matched clips.
        </p>
      </section>
      <div className="research">
        <StudyChart fixed={fixed} cohort={cohort} onChange={setFixed} />
        <section className="cohorts">
          <div className="segment" role="group" aria-label="Validation cohort">
            <Button variant="choice" aria-pressed={matched} onClick={() => setCohort("matched")}>
              Matched clips
            </Button>
            <Button variant="choice" aria-pressed={!matched} onClick={() => setCohort("full")}>
              Full set
            </Button>
          </div>
          <h2>
            {clips(cohort)} {matched ? "shared" : "total"} clips
          </h2>
          <p>
            {matched
              ? "Every combination scores the same clips. Each model trained on the same 2,475 examples with seeds 42, 43 and 44."
              : "The extra Yes clip lacks a usable shoulder reference. It counts as one miss per seed for every shoulder model. Hand and image inputs can score it."}
          </p>
          <p className="fine">
            Hand only measures movement relative to the wrist. Image path adds the wrist’s motion in
            the frame. Shoulder path measures it relative to the body.
          </p>
          <p className="fine">
            Choose a classifier to compare inputs, or choose an input to compare classifiers. Switch
            measures to compare CPU time and model size.
          </p>
        </section>
      </div>
      <RunDetails fixed={fixed} cohort={cohort} />
      <Evidence />
    </div>
  );
}
