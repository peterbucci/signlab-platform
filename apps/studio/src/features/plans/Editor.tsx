import { useId, useState, useRef, useEffect } from "react";
import { Icon } from "../../app/Icon";
import { fields, groupFields as options, newGroup, type FeaturePlan, type Group } from "./contract";
import { landmarks, pointName } from "./landmarks";
import "./editor.css";

const featureNames: Record<Group["kind"], string> = {
  "desktop-v2": "Hand motion · Desktop v2",
  "desktop-v1": "Hand motion · Desktop v1",
  position: "Position",
  distance: "Distance",
  orientation: "Orientation",
};

const labels: Record<string, string> = {
  ...featureNames,
  longest: "Longest tracked hand",
  left: "Left hand",
  right: "Right hand",
  primary: "Primary hand",
  secondary: "Secondary hand",
  image: "Image origin",
  "primary-wrist": "Primary wrist",
  "secondary-wrist": "Secondary wrist",
  shoulders: "Shoulder midpoint",
  torso: "Torso center",
  none: "No scaling",
  "primary-hand": "Primary hand size",
  "secondary-hand": "Secondary hand size",
  "shoulder-width": "Shoulder width",
  xy: "XY · Image plane",
  xyz: "XYZ · Include depth",
  0: "Value",
  1: "Velocity",
  2: "Acceleration",
};

const points = Object.keys(landmarks);
const references = [...(options.reference.anyOf.find((v) => v.enum)?.enum ?? []), ...points];

function optionName(value: string | number) {
  return landmarks[value] ? landmarks[value] + " · " + value : (labels[value] ?? String(value));
}

function Choice<T extends string | number>({
  label,
  value,
  choices,
  change,
  hint,
}: {
  label: string;
  value: T;
  choices: readonly (string | number)[];
  change: (next: T) => void;
  hint?: string;
}) {
  const id = useId();
  return (
    <div className="setting">
      <label>
        {label}
        <span className="setting-control">
          <select
            aria-describedby={hint ? id : undefined}
            value={value}
            onChange={(e) => change(choices[e.target.selectedIndex] as T)}
          >
            {choices.map((v) => (
              <option key={v} value={v}>
                {optionName(v)}
              </option>
            ))}
          </select>
          <Icon name="chevronDown" size={16} />
        </span>
      </label>
      {hint && <small id={id}>{hint}</small>}
    </div>
  );
}

function groupTitle(group: Group) {
  if (group.kind.startsWith("desktop-")) return labels[group.hand] + " motion";
  const kind = featureNames[group.kind];
  if (group.derivative === 0) return kind;
  if (group.kind === "position") return labels[group.derivative];
  return kind + " · " + labels[group.derivative];
}

function groupDescription(group: Group) {
  if (group.kind.startsWith("desktop-"))
    return group.kind === "desktop-v2" ? "Desktop v2 · 21 landmarks" : "Desktop v1 · 21 landmarks";
  const names = group.points.map(pointName);
  if (!names.length) return "Choose a landmark";
  if (group.kind === "position" && names.length > 2)
    return names.length + " landmarks · " + (labels[group.reference] ?? landmarks[group.reference]);
  return names.join(group.kind === "distance" ? " to " : ", ");
}

function GroupFields({ group: g, change }: { group: Group; change: (next: Group) => void }) {
  const desktop = g.kind.startsWith("desktop-");
  const hint = {
    "desktop-v2":
      "Centers 21 landmarks on the wrist and tracks their XYZ positions and velocities.",
    "desktop-v1": "Uses the original live recognizer’s centering for historical comparisons.",
    position: "Track each landmark relative to a reference point.",
    distance: "Measure the distance between two landmarks.",
    orientation: "Measure the angle between two vectors in the image plane.",
  };
  return (
    <>
      <div className="setting-grid">
        <Choice
          label="Feature"
          value={g.kind}
          choices={options.kind.enum}
          hint={hint[g.kind]}
          change={(kind) =>
            change({ ...newGroup(kind), hand: kind.startsWith("desktop-") ? g.hand : "primary" })
          }
        />
        {desktop ? (
          <Choice
            label="Hand"
            value={g.hand}
            choices={options.hand.enum}
            hint={
              g.hand === "primary"
                ? "Uses the primary hand selected for this plan."
                : "Uses the hand tracked alongside the primary hand most often."
            }
            change={(hand) => change({ ...g, hand })}
          />
        ) : (
          <Choice
            label="Measurement"
            value={g.derivative}
            choices={options.derivative.enum}
            hint={
              [
                "Keep the measured value at each time step.",
                "Measure how fast the value changes.",
                "Measure how fast the velocity changes.",
              ][g.derivative]
            }
            change={(derivative) => change({ ...g, derivative })}
          />
        )}
      </div>
      {!desktop && (
        <>
          <div className="group-points">
            <h3>
              {g.kind === "position"
                ? "Landmarks"
                : g.kind === "distance"
                  ? "Endpoints"
                  : "Vector endpoints"}
            </h3>
            {g.kind === "position" ? (
              <>
                <p>Landmarks appear in the model input in this order.</p>
                <ol>
                  {g.points.map((point, i) => (
                    <li key={i}>
                      <span>
                        {i + 1}. {pointName(point)}
                      </span>
                      <button
                        className="solo"
                        aria-label={"Remove landmark " + (i + 1) + " · " + pointName(point)}
                        onClick={() => change({ ...g, points: g.points.filter((_, j) => i !== j) })}
                      >
                        <Icon name="close" size={14} />
                      </button>
                    </li>
                  ))}
                </ol>
                <div className="setting-control">
                  <select
                    aria-label="Append landmark"
                    value=""
                    disabled={g.points.length >= options.points.maxItems}
                    onChange={(event) =>
                      change({ ...g, points: [...g.points.filter(Boolean), event.target.value] })
                    }
                  >
                    <option disabled value="">
                      Add a landmark…
                    </option>
                    {points.map((point) => (
                      <option key={point} value={point} disabled={g.points.includes(point)}>
                        {optionName(point)}
                      </option>
                    ))}
                  </select>
                  <Icon name="chevronDown" size={16} />
                </div>
                <details>
                  <summary>Edit landmark IDs</summary>
                  <label>
                    Ordered landmarks
                    <input
                      spellCheck={false}
                      value={g.points.join(",")}
                      onChange={(event) =>
                        change({
                          ...g,
                          points: event.target.value.split(",").map((point) => point.trim()),
                        })
                      }
                    />
                  </label>
                  <small>
                    Separate IDs with commas. Use primary.0–20, secondary.0–20 or pose.0–32.
                  </small>
                </details>
              </>
            ) : (
              <div className="setting-grid">
                {g.points.map((point, i) => (
                  <Choice
                    key={i}
                    label={
                      g.kind === "distance"
                        ? "Point " + (i + 1)
                        : "Vector " + (i < 2 ? "1" : "2") + " · " + (i % 2 ? "End" : "Start")
                    }
                    value={point}
                    choices={points}
                    change={(next) =>
                      change({ ...g, points: g.points.map((p, j) => (i === j ? next : p)) })
                    }
                  />
                ))}
              </div>
            )}
          </div>
          {g.kind !== "orientation" && (
            <div className="setting-grid geometry">
              {g.kind === "position" && (
                <Choice
                  label="Reference"
                  value={g.reference}
                  choices={references}
                  hint="The origin for all positions in this group."
                  change={(reference) => change({ ...g, reference })}
                />
              )}
              <Choice
                label="Scale"
                value={g.scale}
                choices={options.scale.enum}
                hint={
                  g.scale === "none"
                    ? "Keep the original units."
                    : g.scale === "shoulder-width"
                      ? "Divide by the distance between shoulders."
                      : "Divide by the distance from wrist to middle finger base."
                }
                change={(scale) => change({ ...g, scale })}
              />
              <Choice
                label="Axes"
                value={g.axes}
                choices={options.axes.enum}
                hint="Use XY when combining hand and body landmarks."
                change={(axes) => change({ ...g, axes })}
              />
            </div>
          )}
        </>
      )}
    </>
  );
}

export function Editor({ plan, edit }: { plan: FeaturePlan; edit: (value: FeaturePlan) => void }) {
  const groups = plan.groups;
  const [selected, select] = useState<Group>();
  const index = Math.max(0, selected ? groups.indexOf(selected) : 0);
  const group = groups[index];
  const list = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    const el = list.current;
    const item = el?.children[index];
    if (!el || !(item instanceof HTMLElement)) return;
    if (item.offsetTop < el.scrollTop) el.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > el.scrollTop + el.clientHeight)
      el.scrollTop = item.offsetTop + item.offsetHeight - el.clientHeight;
  }, [index, groups.length]);

  function replace(next: readonly Group[], active: Group | undefined) {
    select(active);
    edit({ ...plan, groups: next });
  }
  function move(offset: number) {
    if (!group) return;
    const next = [...groups];
    next.splice(index, 1);
    next.splice(index + offset, 0, group);
    replace(next, group);
  }
  if (!group) return null;
  return (
    <div className="plan-editor">
      <section className="plan-settings">
        <h2>Hand selection and timing</h2>
        <div className="setting-grid">
          <Choice
            label="Primary hand"
            choices={fields.primary.enum}
            value={plan.primary}
            hint={
              plan.primary === "longest"
                ? "Use the hand with the most reliable observations."
                : "Use the longest track identified as the " + plan.primary + " hand."
            }
            change={(primary) => edit({ ...plan, primary })}
          />
          {(["max_gap_us", "max_age_us"] as const).map((key) => (
            <div className="setting" key={key}>
              <label>
                {key === "max_gap_us" ? "Maximum gap" : "Maximum age"} (µs)
                <input
                  type="number"
                  min={fields[key].minimum}
                  max={fields[key].maximum}
                  aria-describedby={id + key}
                  value={Number.isNaN(plan[key]) ? "" : plan[key]}
                  onChange={(event) => edit({ ...plan, [key]: event.target.valueAsNumber })}
                />
              </label>
              <small id={id + key}>
                {key === "max_gap_us"
                  ? "Skip gaps longer than " +
                    (Number.isFinite(plan[key]) ? plan[key] / 1000 + " ms." : "this limit.")
                  : Number.isFinite(plan[key])
                    ? "Require a detection within " + plan[key] / 1000 + " ms of each time step."
                    : "Limit the time to the nearest detection."}
              </small>
            </div>
          ))}
        </div>
      </section>
      <section className="feature-groups">
        <div className="row">
          <div>
            <h2>Feature groups</h2>
            <p>Group order determines the order of features in the model input.</p>
          </div>
          <button
            disabled={groups.length >= fields.groups.maxItems}
            onClick={() => {
              const added = newGroup("position");
              replace([...groups, added], added);
            }}
          >
            + Add group
          </button>
        </div>
        <div className="group-layout">
          <div className="group-list" role="group" aria-label="Feature group order" ref={list}>
            {groups.map((g, i) => (
              <button key={i} aria-pressed={i === index} onClick={() => select(g)}>
                <span>{i + 1}</span>
                <span>
                  {groupTitle(g)}
                  <small>{groupDescription(g)}</small>
                </span>
              </button>
            ))}
          </div>
          <div className="group-picker setting-control">
            <select
              aria-label="Select feature group"
              value={index}
              onChange={(event) => select(groups[Number(event.target.value)])}
            >
              {groups.map((g, i) => (
                <option value={i} key={i}>
                  {i + 1}. {groupTitle(g)} · {groupDescription(g)}
                </option>
              ))}
            </select>
            <Icon name="chevronDown" size={16} />
          </div>
          <fieldset className="group-settings" aria-label={"Group " + (index + 1)}>
            <div className="row">
              <h3>
                Group {index + 1} of {groups.length}
              </h3>
              {groups.length > 1 && (
                <div className="actions">
                  <button disabled={index === 0} onClick={() => move(-1)}>
                    Move up
                  </button>
                  <button disabled={index === groups.length - 1} onClick={() => move(1)}>
                    Move down
                  </button>
                  <button
                    className="danger"
                    disabled={groups.length <= fields.groups.minItems}
                    onClick={() => {
                      const next = groups.filter((_, i) => i !== index);
                      replace(next, next[index] ?? next[index - 1]);
                    }}
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
            <GroupFields
              group={group}
              change={(updated) =>
                replace(
                  groups.map((g, i) => (i === index ? updated : g)),
                  updated,
                )
              }
            />
          </fieldset>
        </div>
      </section>
    </div>
  );
}
