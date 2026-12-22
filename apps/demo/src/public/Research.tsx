import { PageLink, SourceLink } from "./Links";

export function Research() {
  return (
    <div className="page info research">
      <section className="pagehead">
        <p className="eyebrow">Research</p>
        <h1 tabIndex={-1}>Why does a gesture get missed?</h1>
        <p className="lead">
          Imagine signing Hello and then Yes. If the system is still processing Hello, it can miss
          the start of Yes. How can we tell where things went wrong?
        </p>
        <div className="row fine">
          <SourceLink file="PERFORMANCE.md">Read the test protocol</SourceLink>
          <PageLink to="/demo">Trace Hello</PageLink>
        </div>
      </section>
      <section className="card">
        <h2 className="sub">What we test</h2>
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
    </div>
  );
}
