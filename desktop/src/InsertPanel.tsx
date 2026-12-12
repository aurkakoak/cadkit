import { useState } from "react";
import { Crosshair, Download } from "lucide-react";
import "./inserts.css";

type Entry = { diameter: number; depth: number };
type Fit = {
  status: "pass" | "fail" | "unverified";
  problems: string[];
  pilot_diameter_mm: number | null;
  pilot_length_mm: number | null;
  outer_diameter_mm: number | null;
  length_mm: number | null;
  start_clearance_mm: number | null;
  body_interference_mm: number | null;
  bottom_clearance_mm: number | null;
  free_start_mm: number | null;
  mouth_mm: number;
  bore_mm: number;
  entry_depth_mm: number;
  suggested_entry: Entry | null;
  native_status?: Fit["status"];
};
export type InsertReceiver = {
  id: string;
  part: string;
  feature: string;
  thread: string | null;
  sites: { site: number; pilot_overlap_mm3?: number }[];
  pocket: Entry & { entry?: Entry };
  fit: Fit;
  trial?: { fit: Fit };
};

const mm = (v: number | null) =>
  v == null ? "—" : Number(v.toFixed(3)).toString();
const reasons: Record<string, string> = {
  pilot_blocked: "Pilot blocked",
  low_clearance: "Low clearance",
  loose_bore: "Loose bore",
  shallow_pocket: "Shallow pocket",
  no_knurl_contact: "No knurl contact",
  native_obstruction: "CAD obstruction",
};
function outcome(fit: Fit) {
  if (fit.status === "unverified") return "Unverified";
  return (
    reasons[fit.problems[0]] ?? (fit.status === "pass" ? "Starts" : "Check fit")
  );
}

function Section({ fit, depth }: { fit: Fit; depth: number }) {
  const length = fit.length_mm;
  const pilot = fit.pilot_diameter_mm;
  const ring = fit.pilot_length_mm;
  const scale = Math.min(
    98 / Math.max(fit.mouth_mm, fit.outer_diameter_mm ?? 0),
    108 / (depth + (length ?? 0)),
  );
  const bore = (fit.bore_mm * scale) / 2;
  const entry = (fit.mouth_mm * scale) / 2;
  const step = fit.entry_depth_mm * scale;
  const floor = depth * scale;
  const outer = ((fit.outer_diameter_mm ?? 0) * scale) / 2;
  const start = (fit.free_start_mm ?? 0) * scale;
  const top = start - (length ?? 0) * scale;
  const shoulder = start - (ring ?? 0) * scale;
  const tip = ((pilot ?? 0) * scale) / 2;
  return (
    <svg role="img" aria-label="Cold pilot entry section" viewBox="0 0 240 140">
      <g transform={`translate(68 ${20 + (length ?? 0) * scale})`}>
        <path
          d={`M-60 0 H${-entry} V${step} H${-bore} V${floor} H${bore} V${step} H${entry} V0 H60 V${floor + 6} H-60 Z`}
          fill="var(--quiet)"
          fillOpacity=".28"
          stroke="var(--muted)"
        />
        {pilot && ring && length && outer > 0
          ? [-1, 1].map((sign) => (
              <g key={sign} transform={`scale(${sign} 1)`}>
                <path
                  d={`M${tip * 0.64} ${top} H${outer} V${shoulder} H${tip} V${start} H${tip * 0.64} Z`}
                  fill="#d99b47"
                  fillOpacity=".55"
                  stroke="#d99b47"
                />
                <path
                  d={`M${tip * 0.64} ${shoulder} H${tip} V${start} H${tip * 0.64} Z`}
                  fill={
                    fit.problems.includes("pilot_blocked")
                      ? "var(--diff-removed)"
                      : "var(--accent)"
                  }
                />
              </g>
            ))
          : null}
        <path
          d={`M0 ${-((length ?? 0) * scale)} V${floor + 6}`}
          stroke="var(--muted)"
          strokeDasharray="5 3"
        />
        <path
          d={`M${entry} 0 H70 M${bore} ${(step + floor) / 2} H70`}
          stroke="var(--muted)"
        />
        <g fill="var(--text)" fontSize={11}>
          <text x="75" y="-2">
            Entry Ø{mm(fit.mouth_mm)}
          </text>
          <text x="75" y={(step + floor) / 2 + 5}>
            Bore Ø{mm(fit.bore_mm)}
          </text>
        </g>
      </g>
    </svg>
  );
}

function Receiver({
  row,
  revision,
}: {
  row: InsertReceiver;
  revision: string;
}) {
  const { pocket, fit } = row;
  const [pilot, setPilot] = useState(String(fit.pilot_diameter_mm ?? ""));
  const [length, setLength] = useState(String(fit.pilot_length_mm ?? ""));
  const [printed, setPrinted] = useState(String(pocket.diameter));
  const [target, setTarget] = useState("0.1");
  const [diameter, setDiameter] = useState(
    mm(
      pocket.entry?.diameter ??
        (row.thread?.startsWith("M3-") && pocket.diameter < 4.1
          ? 4.1
          : pocket.diameter + 0.1),
    ),
  );
  const [depth, setDepth] = useState(
    mm(
      pocket.entry?.depth ??
        fit.pilot_length_mm ??
        Math.min(0.8, pocket.depth / 2),
    ),
  );
  const [straight, setStraight] = useState(false);
  const [showTrial, setShowTrial] = useState(false);
  const [checked, setChecked] = useState<InsertReceiver | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [sizes, setSizes] = useState("");
  const request = { revision, id: row.id, feature: row.feature };
  const current = checked?.fit ?? fit;
  const trial = checked?.trial?.fit;
  const suggested = current.suggested_entry;
  const options = Array.from(
    new Set([
      pocket.diameter,
      ...[-0.05, 0, 0.05, 0.1]
        .map((offset) => +(Number(diameter) + offset).toFixed(2))
        .filter((d) => d > pocket.diameter),
    ]),
  ).join(", ");
  function reset() {
    setChecked(null);
    setShowTrial(false);
    setError("");
    setSaved(false);
  }
  async function run(exporting = false) {
    setBusy(true);
    setError("");
    setSaved(false);
    try {
      if (exporting) {
        const result = await window.cadkit.design("export_insert_coupon", {
          ...request,
          entry_depth: straight ? null : Number(depth),
          diameters: (sizes || options)
            .trim()
            .split(/[,\s]+/)
            .map(Number),
        });
        setSaved(!!result);
      } else {
        const report = await window.cadkit.design("inspect_inserts", {
          ...request,
          native: true,
          ...(pilot && length
            ? { pilot_diameter: Number(pilot), pilot_length: Number(length) }
            : {}),
          undersize: pocket.diameter - Number(printed),
          clearance: Number(target),
          ...(straight
            ? { trial_bore: Number(diameter) }
            : { entry_diameter: Number(diameter), entry_depth: Number(depth) }),
        });
        setChecked(report.receivers[0]);
        setShowTrial(true);
      }
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy(false);
    }
  }
  function field(
    label: string,
    value: string,
    set: (v: string) => void,
    min = 0.001,
    required = true,
  ) {
    return (
      <label>
        {label}
        <input
          type="number"
          step="any"
          required={required}
          min={min}
          placeholder="Measure"
          value={value}
          onChange={(e) => {
            set(e.target.value);
            reset();
          }}
        />
      </label>
    );
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void run();
      }}
    >
      <fieldset disabled={busy}>
        <div className="insert-line">
          <strong>
            {row.thread} · {mm(fit.length_mm)} mm
          </strong>
          <span>
            CAD Ø{mm(pocket.diameter)} × {mm(pocket.depth)}
          </span>
        </div>
        {trial && (
          <div className="insert-toggle" role="group" aria-label="Section">
            <button
              type="button"
              aria-pressed={!showTrial}
              onClick={() => setShowTrial(false)}
            >
              Current
            </button>
            <button
              type="button"
              aria-pressed={showTrial}
              onClick={() => setShowTrial(true)}
            >
              Trial
            </button>
          </div>
        )}
        <Section
          fit={trial && showTrial ? trial : current}
          depth={pocket.depth}
        />
        <div className="insert-grid">
          {field(
            "Pilot Ø",
            pilot,
            setPilot,
            0.001,
            Boolean(length) || fit.pilot_diameter_mm != null,
          )}
          {field(
            "Pilot length",
            length,
            setLength,
            0.001,
            Boolean(pilot) || fit.pilot_length_mm != null,
          )}
          {field("Printed bore Ø", printed, setPrinted)}
          {field("Target gap Ø", target, setTarget, 0)}
        </div>
        <div className="insert-toggle" role="group" aria-label="Trial pocket">
          <button
            type="button"
            aria-pressed={!straight}
            onClick={() => {
              setStraight(false);
              reset();
            }}
          >
            Stepped
          </button>
          <button
            type="button"
            aria-pressed={straight}
            onClick={() => {
              setStraight(true);
              reset();
            }}
          >
            Straight
          </button>
        </div>
        <div className="insert-grid">
          {field(
            straight ? "Trial bore Ø" : "Trial entry Ø",
            diameter,
            setDiameter,
          )}
          {straight ? (
            <label>
              Depth
              <input disabled value={pocket.depth} />
            </label>
          ) : (
            field("Entry depth", depth, setDepth)
          )}
        </div>
        <button type="submit" aria-label="Check insert fit">
          Check
        </button>
        <div className="insert-line">
          <span>{checked ? "Current" : "Nominal"}</span>
          <strong data-result={current.status}>
            {outcome(current)} · {mm(current.start_clearance_mm)} mm
          </strong>
        </div>
        {trial && (
          <div className="insert-line">
            <span>Trial</span>
            <strong data-result={trial.status}>
              {outcome(trial)} · {mm(trial.start_clearance_mm)} mm
            </strong>
          </div>
        )}
        {checked && (
          <div className="insert-line">
            <span>CAD obstructions</span>
            <strong>
              {current.native_status === "unverified"
                ? "—"
                : checked.sites.filter(
                    (site) => (site.pilot_overlap_mm3 ?? 0) > 1e-6,
                  ).length +
                  " / " +
                  checked.sites.length}
            </strong>
          </div>
        )}
        <div className="insert-line">
          <span>Interference Ø</span>
          <strong>
            {mm(current.body_interference_mm)}
            {trial && straight ? " → " + mm(trial.body_interference_mm) : ""} mm
          </strong>
        </div>
        <div className="insert-line">
          <span>Floor clearance</span>
          <strong>{mm(current.bottom_clearance_mm)} mm</strong>
        </div>
        {suggested && trial?.status !== "pass" && (
          <button
            type="button"
            onClick={() => {
              setStraight(false);
              setDiameter(mm(suggested.diameter));
              setDepth(mm(suggested.depth));
              reset();
            }}
          >
            Try Ø{mm(suggested.diameter)} × {mm(suggested.depth)}
          </button>
        )}
        <details>
          <summary>Calibration strip</summary>
          <label>
            {straight ? "Bore diameters (mm)" : "Entry diameters (mm)"}
            <input
              value={sizes}
              placeholder={options}
              onChange={(e) => {
                setSizes(e.target.value);
                setSaved(false);
              }}
            />
          </label>
          <button type="button" onClick={() => void run(true)}>
            <Download size={13} />
            {saved ? "Saved" : "Export STL…"}
          </button>
        </details>
        {error && <span role="alert">{error}</span>}
      </fieldset>
    </form>
  );
}

export function InsertPanel({
  receivers,
  revision,
  onPick,
}: {
  receivers: InsertReceiver[];
  revision: string;
  onPick?: (id: string) => void;
}) {
  const [index, setIndex] = useState(0);
  const row = receivers[index] ?? receivers[0];
  return (
    <div className="insert-panel">
      <div className="insert-line">
        <select
          aria-label="Insert receiver"
          value={index}
          onChange={(e) => setIndex(+e.target.value)}
        >
          {receivers.map((r, i) => (
            <option key={i} value={i} title={r.id}>
              {receivers.filter(
                (other) => other.part === r.part && other.feature === r.feature,
              ).length > 1
                ? r.id
                : r.part}{" "}
              · {r.feature} × {r.sites.length}
            </option>
          ))}
        </select>
        {onPick && (
          <button
            type="button"
            title={row.id}
            aria-label="Select insert receiver"
            onClick={() => onPick(row.id)}
          >
            <Crosshair size={14} />
          </button>
        )}
      </div>
      <Receiver key={index} row={row} revision={revision} />
    </div>
  );
}
