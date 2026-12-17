import { fields, groupFields as options, newGroup, type FeaturePlan, type Group } from "./contract";

function Choice<T extends string | number>({
  label,
  value,
  choices,
  change,
}: {
  label: string;
  value: T;
  choices: readonly (string | number)[];
  change: (next: T) => void;
}) {
  return (
    <label>
      {label}
      <select value={value} onChange={(e) => change(choices[e.target.selectedIndex] as T)}>
        {choices.map((v) => (
          <option key={v} value={v}>
            {String(v).replaceAll("-", " ")}
          </option>
        ))}
      </select>
    </label>
  );
}

const points = ["primary", "secondary", "pose"].flatMap((stream) =>
  Array.from({ length: stream === "pose" ? 33 : 21 }, (_, i) => stream + "." + i),
);
const references = [...(options.reference.anyOf.find((v) => v.enum)?.enum ?? []), ...points];

function GroupFields({ group: g, change }: { group: Group; change: (next: Group) => void }) {
  const desktop = g.kind.startsWith("desktop-");
  return (
    <>
      <div className="fields">
        <Choice
          label="Feature"
          value={g.kind}
          choices={options.kind.enum}
          change={(kind) =>
            change({ ...newGroup(kind), hand: kind.startsWith("desktop-") ? g.hand : "primary" })
          }
        />
        {desktop ? (
          <Choice
            label="Hand"
            value={g.hand}
            choices={options.hand.enum}
            change={(hand) => change({ ...g, hand })}
          />
        ) : (
          <>
            {g.kind === "position" && (
              <Choice
                label="Reference"
                value={g.reference}
                choices={references}
                change={(reference) => change({ ...g, reference })}
              />
            )}
            {g.kind !== "orientation" && (
              <>
                <Choice
                  label="Scale"
                  value={g.scale}
                  choices={options.scale.enum}
                  change={(scale) => change({ ...g, scale })}
                />
                <Choice
                  label="Axes"
                  value={g.axes}
                  choices={options.axes.enum}
                  change={(axes) => change({ ...g, axes })}
                />
              </>
            )}
            <Choice
              label="Derivative order"
              value={g.derivative}
              choices={options.derivative.enum}
              change={(derivative) => change({ ...g, derivative })}
            />
          </>
        )}
      </div>
      {desktop ? (
        <p>21 hand landmarks · XYZ positions and velocities</p>
      ) : (
        <div className="fields">
          <label>
            {g.kind === "orientation"
              ? "Two vectors, in endpoint order"
              : g.kind === "distance"
                ? "Two endpoints"
                : "Ordered landmarks"}
            <input
              spellCheck={false}
              value={g.points.join(",")}
              onChange={(event) =>
                change({ ...g, points: event.target.value.split(",").map((point) => point.trim()) })
              }
            />
          </label>
          <label>
            Append landmark
            <select
              value=""
              onChange={(event) =>
                change({ ...g, points: [...g.points.filter(Boolean), event.target.value] })
              }
            >
              <option disabled value="">
                Select a point
              </option>
              {points.map((point) => (
                <option key={point}>{point}</option>
              ))}
            </select>
          </label>
        </div>
      )}
    </>
  );
}

export function Editor({ plan, edit }: { plan: FeaturePlan; edit: (value: FeaturePlan) => void }) {
  const groups = plan.groups;
  function move(index: number, offset: number) {
    const next = [...groups];
    const [item] = next.splice(index, 1);
    if (item) next.splice(index + offset, 0, item);
    edit({ ...plan, groups: next });
  }
  return (
    <>
      <section>
        <h2>Hand selection and timing</h2>
        <div className="fields">
          <Choice
            label="Primary hand"
            choices={fields.primary.enum}
            value={plan.primary}
            change={(primary) => edit({ ...plan, primary })}
          />
          {(["max_gap_us", "max_age_us"] as const).map((key) => (
            <label key={key}>
              {key === "max_gap_us" ? "Maximum gap" : "Maximum age"} (µs)
              <input
                type="number"
                min={fields[key].minimum}
                max={fields[key].maximum}
                value={Number.isNaN(plan[key]) ? "" : plan[key]}
                onChange={(event) => edit({ ...plan, [key]: event.target.valueAsNumber })}
              />
            </label>
          ))}
        </div>
        <details>
          <summary>How timing works</summary>
          <p>
            The longest reliable track wins. Left or right also requires a majority of matching
            observations. The secondary track overlaps the primary most often.
          </p>
          <p>
            Desktop features retain their original frame-based transform. Additional features use
            source timestamps, with velocities per second and accelerations per second squared.
            Interpolation requires adjacent observations within the gap limit and a nearest
            observation within the age limit.
          </p>
        </details>
      </section>
      <section>
        <div className="row">
          <h2>Feature groups</h2>
          <button
            disabled={groups.length >= fields.groups.maxItems}
            onClick={() => edit({ ...plan, groups: [...groups, newGroup("position")] })}
          >
            + Add group
          </button>
        </div>
        <p>
          Use comma-separated points in channel order. Derivative orders 0, 1 and 2 give values,
          velocities and accelerations.
        </p>
        <details>
          <summary>Landmarks and coordinate spaces</summary>
          <p>
            Use primary.0–20, secondary.0–20 or pose.0–32. Each hand starts at the wrist. Use
            unmirrored image XY across streams. Depth requires a shared origin.
          </p>
          <p>
            Shoulders uses the shoulder midpoint. Torso uses the center between shoulder and hip
            midpoints. Scale by shoulder width in XY or by the XYZ distance from wrist to point 9.
            Add a wrist position group to retain motion outside the centered handshape.
          </p>
        </details>
        {groups.map((group, i) => (
          <fieldset key={i}>
            <legend>Group {i + 1}</legend>
            <GroupFields
              group={group}
              change={(updated) =>
                edit({ ...plan, groups: groups.map((g, j) => (i === j ? updated : g)) })
              }
            />
            <div className="actions">
              <button disabled={i === 0} onClick={() => move(i, -1)}>
                Move up
              </button>
              <button disabled={i === groups.length - 1} onClick={() => move(i, 1)}>
                Move down
              </button>
              <button
                disabled={groups.length <= fields.groups.minItems}
                onClick={() => edit({ ...plan, groups: groups.filter((_, j) => j !== i) })}
              >
                Remove
              </button>
            </div>
          </fieldset>
        ))}
      </section>
    </>
  );
}
