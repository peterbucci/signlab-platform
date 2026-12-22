import { HandOverview } from "./HandDiagram";
import { PageLink, SourceLink } from "./Links";
import { StudioTour } from "./StudioTour";

export function Overview() {
  return (
    <>
      <section className="hero page">
        <div>
          <div className="eyebrow">Machine learning &nbsp; / &nbsp; Research platform</div>
          <h1 tabIndex={-1}>
            From landmarks
            <br />
            to <em>live recognition.</em>
          </h1>
          <p className="lead">
            SignLab is an end-to-end machine learning platform for sign recognition. Its research
            tools prepare video data, train and compare models, and test recognition in a local
            browser.
          </p>
          <div className="row actions">
            <PageLink to="/studio" primary>
              Explore Studio
            </PageLink>
            <PageLink to="/demo">Try the landmark demo</PageLink>
          </div>
          <div className="tags row">
            <span>Versioned inputs</span>
            <span>27 training runs</span>
            <span>5 isolated signs</span>
          </div>
        </div>
        <HandOverview />
      </section>
      <StudioTour />
      <section className="band">
        <div className="page">
          <div>
            <div className="num">01</div>
            <h2 className="sub">Prepare the inputs</h2>
            <p>
              Python tools extract landmarks, normalize coordinates and track which inputs are
              available for each clip.
            </p>
          </div>
          <div>
            <div className="num">02</div>
            <h2 className="sub">Repeat the experiment</h2>
            <p>
              The training command fixes the data split, feature recipe and random seed. Studio
              displays reviewed comparisons.
            </p>
          </div>
          <div>
            <div className="num">03</div>
            <h2 className="sub">Connect the workflow</h2>
            <p>
              Planned Studio jobs will link each run to its inputs, saved model checkpoints and
              reports.
            </p>
            <PageLink to="/engineering">See the architecture</PageLink>
          </div>
        </div>
      </section>
      <section className="duo page">
        <div>
          <div className="eyebrow">Inside the research</div>
          <h2>
            Why does a gesture
            <br />
            get missed?
          </h2>
          <p className="lead">
            If you sign Hello and then Yes, the system can miss the second gesture while processing
            the first.
          </p>
          <div className="actions">
            <PageLink to="/research" primary>
              Explore the research
            </PageLink>
          </div>
        </div>
        <div className="card">
          <h2 className="sub">Where did the signal disappear?</h2>
          <p>
            First check which frames reached the hand tracker. Then check where the detector split
            the two gestures. A classifier can only label the movement it receives.
          </p>
        </div>
      </section>
    </>
  );
}

export function Studio() {
  return (
    <>
      <div className="page pagehead studio-intro">
        <div className="eyebrow">Product preview</div>
        <h1 tabIndex={-1}>
          The experiment <em>workspace.</em>
        </h1>
        <p className="lead">
          Today, Studio edits feature plans and displays reviewed results. The integrated workflow
          below is a design proposal.
        </p>
      </div>
      <StudioTour />
      <div className="page onward">
        <PageLink to="/engineering" primary>
          See the architecture
        </PageLink>
      </div>
    </>
  );
}

const layers = [
  [
    "Data & features",
    "Version the inputs",
    "Python tools extract hand and pose landmarks. Feature recipes define motion, missing values and normalization. The study separates signers across splits and fits statistics on training clips alone.",
    "A dataset catalog and artifact registry will show reuse permissions, content hashes and input versions.",
  ],
  [
    "Training",
    "Repeat each run",
    "Local Python jobs train models from the command line. The study fixes the split, seeds, optimizer, input order and checkpoint selection rule before training.",
    "Studio will submit jobs through FastAPI to a separate Python worker. PostgreSQL will track attempts, parameters and outputs.",
  ],
  [
    "Evaluation",
    "Separate the evidence",
    "Studio displays reviewed validation results. The study used validation to select checkpoints and kept the independent test set sealed.",
    "Test reports will link each frozen model to an independent split. Live sessions will measure recognition separately.",
  ],
  [
    "Deployment",
    "Keep recognition responsive",
    "Local tools run MediaPipe tracking and ONNX inference in separate browser workers. The public demo uses a drawing.",
    "Studio will load approved private models directly. Public live recognition would require device testing and separate approval.",
  ],
] as const;

export function Engineering() {
  return (
    <div className="page info">
      <section className="pagehead">
        <div className="eyebrow">Engineering &nbsp; / &nbsp; Architecture</div>
        <h1 tabIndex={-1}>
          How the pieces <em>fit.</em>
        </h1>
        <p className="lead">
          SignLab connects data preparation, model training and browser recognition. Explore what
          runs today and how the two applications will work together.
        </p>
      </section>
      <div className="layers">
        {layers.map(([name, title, now, later], i) => (
          <section key={name} className="layer">
            <div className="eyebrow">
              0{i + 1} &nbsp; {name}
            </div>
            <h2 className="sub">{title}</h2>
            <p>
              <b>Implemented</b> {now}
            </p>
            <p>
              <b>Planned</b> {later}
            </p>
          </section>
        ))}
      </div>
      <div className="research">
        <section className="card">
          <div className="eyebrow">Reproducibility</div>
          <h2 className="sub">Repeat the comparison</h2>
          <p>
            Three classifiers, three inputs and three seeds give 27 training runs. Each uses 30 time
            points, the Adam optimizer with a learning rate of 0.0003, batches of 32 and at most 30
            epochs. Hashes identify the exact inputs.
          </p>
          <p className="fine">
            Training requires authorized data. Rebuilding the report from saved runs requires
            private checkpoints.
          </p>
          <div className="row fine">
            <SourceLink file="CROSS_STUDY.md">Study protocol</SourceLink>
            <PageLink to="/research">Research methods</PageLink>
          </div>
        </section>
        <section className="card">
          <div className="eyebrow">Boundaries</div>
          <h2 className="sub">Two applications</h2>
          <p>
            The public site stands alone. The private Studio and local camera tools currently open
            separately. The proposed workspace brings them together.
          </p>
          <p className="fine">
            Managed storage will hold private video, landmarks and model files. The database will
            reference them by ID. This site has no access to that storage.
          </p>
          <div className="fine">
            <PageLink to="/studio">Preview Studio</PageLink>
          </div>
        </section>
      </div>
    </div>
  );
}

export function About() {
  return (
    <div className="page info">
      <div className="pagehead">
        <div className="eyebrow">About &nbsp; / &nbsp; Peter Bucci</div>
        <h1 tabIndex={-1}>
          Inside <em>SignLab.</em>
        </h1>
        <p className="lead">
          SignLab connects dataset preparation, reproducible experiments and browser-based
          recognition. The first study focuses on five isolated signs. When the system misses a
          gesture, did the tracker, timing or classifier cause the mistake?
        </p>
      </div>
      <div className="research">
        <section className="card">
          <h2 className="sub">The public website</h2>
          <p>
            Explore hand landmarks without sharing video. The illustrated demo makes no predictions.
            Recognizing five individual gestures cannot translate conversations or capture the
            grammar of a signed language.
          </p>
          <div className="fine">
            <PageLink to="/demo">Explore the illustration</PageLink>
          </div>
        </section>
        <section className="card">
          <h2 className="sub">SignLab Studio</h2>
          <p>
            The private workspace supports feature plans and comparisons. The proposed workflow
            connects dataset selection, training, evaluation and live tests. Private datasets and
            models stay outside this site.
          </p>
          <div className="fine">
            <PageLink to="/studio">Preview Studio</PageLink>
          </div>
        </section>
      </div>
      <SourceLink>Explore the repository</SourceLink>
    </div>
  );
}
