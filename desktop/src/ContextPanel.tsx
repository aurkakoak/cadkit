import { memo, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronRight,
  CircleDashed,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  LocateFixed,
  MessageSquare,
  Pin,
  PinOff,
  Printer,
  RefreshCw,
  ShieldCheck,
  X,
} from "lucide-react";
import { AnnotationMarkdown } from "./AnnotationCard";
import { InsertPanel } from "./InsertPanel";
import { ConnectionIcon, ConnectionInspector } from "./ConnectionsPanel";
import { FindingList, ValidationPanel } from "./ValidationPanel";
import { findingSubject } from "./validation";
import {
  connectionFindings,
  connectionIds,
  findingCounts,
  relatedConnections,
} from "./mechanics";
import { sceneBounds } from "./clip";
import { isIsolated, type VisibilityState } from "./visibility";
import type {
  Connection,
  ConnectionKind,
  ConnectionSelection,
  MechanicalFinding,
  MechanicalReport,
  Measurement,
  Mechanics,
  Part,
  Snapshot,
} from "./types";

const title = (value: string) =>
  value
    .split(/[-_]/g)
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");

const mm = (value: number) => value.toFixed(3);

function formatParamValue(value: unknown, unit: string): string {
  const text =
    typeof value === "number"
      ? Number(value.toFixed(3)).toString()
      : Array.isArray(value)
        ? value.join(", ")
        : String(value);
  return unit ? `${text} ${unit}` : text;
}

const ParameterGrid = memo(function ParameterGrid({
  parameters,
}: {
  parameters: Snapshot["project"]["parameters"];
}) {
  return (
    <div className="ctx-kv-grid ctx-parameters">
      {parameters.map((param) => (
        <div
          className={param.name.length > 20 ? "ctx-kv span-2" : "ctx-kv"}
          key={param.name}
          title={[param.name, param.description].filter(Boolean).join("\n")}
        >
          <span>{param.name}</span>
          <strong className="ctx-mono">
            {formatParamValue(param.value, param.unit)}
          </strong>
        </div>
      ))}
    </div>
  );
});

export function ContextSection({
  id,
  title: heading,
  badge,
  defaultOpen = true,
  forceOpen = false,
  children,
}: {
  id: string;
  title: string;
  badge?: ReactNode;
  defaultOpen?: boolean;
  forceOpen?: boolean;
  children: ReactNode;
}) {
  const storageKey = `cadkit.ctx.${id}`;
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved === "1") return true;
      if (saved === "0") return false;
    } catch {
      // Ignore storage access failures.
    }
    return defaultOpen;
  });
  const isOpen = forceOpen || open;
  return (
    <details
      className="ctx-section"
      open={isOpen}
      onToggle={(event) => {
        const next = (event.currentTarget as HTMLDetailsElement).open;
        setOpen(next);
        try {
          localStorage.setItem(storageKey, next ? "1" : "0");
        } catch {
          // Ignore storage access failures.
        }
      }}
    >
      <summary>
        <span className="ctx-section-left">
          <ChevronRight size={12} className="ctx-chevron" aria-hidden="true" />
          <span>{heading}</span>
        </span>
        {badge !== undefined && (
          <span className="ctx-section-badge">{badge}</span>
        )}
      </summary>
      <div className="ctx-section-body">{children}</div>
    </details>
  );
}

interface ContextPanelProps {
  open: boolean;
  pinned: boolean;
  onTogglePin: () => void;
  contextView: "selection" | "checks";
  onOpenChecks: () => void;
  onCloseChecks: () => void;
  canBack: boolean;
  onBack: () => void;
  tab: "assembly" | "connections" | "parts" | "guides";
  scene: Snapshot | null;
  mechanics: Mechanics;
  mechanicalReport: MechanicalReport | null;
  validating: boolean;
  validationError: string;
  onRunValidation: () => void;
  onShowFinding: (finding: MechanicalFinding) => void;
  selected: string[];
  chosen: Snapshot["components"][number] | null;
  part: Part | null;
  connection: Connection | null;
  selectedConnection: ConnectionSelection | null;
  onSelectConnection: (kind: ConnectionKind, id: string) => void;
  onPick: (id: string, multiple?: boolean) => void;
  onClearSelection: () => void;
  visibility: VisibilityState;
  hidden: Set<string>;
  onIsolate: (ids: string[]) => void;
  onToggleComponentHidden: (id: string) => void;
  onFocusIds: (ids: string[]) => void;
  onIsolateConnection: (connection: Connection, kind: ConnectionKind) => void;
  onHoverIds: (ids: string[]) => void;
  onAddNote: (targetId: string) => void;
  measurement: Measurement | null;
  measuring: boolean;
  measureError: string;
  previewActive: boolean;
  onResetPreview: () => void;
  exporting: boolean;
  onExportPart: () => void;
  onPrintPart: (partName: string) => void;
}

export function ContextPanel(props: ContextPanelProps) {
  const {
    open,
    pinned,
    onTogglePin,
    contextView,
    onOpenChecks,
    onCloseChecks,
    canBack,
    onBack,
    tab,
    scene,
    mechanics,
    mechanicalReport,
    validating,
    validationError,
    onRunValidation,
    onShowFinding,
    selected,
    chosen,
    part,
    connection,
    selectedConnection,
    onSelectConnection,
    onPick,
    onClearSelection,
    visibility,
    hidden,
    onIsolate,
    onToggleComponentHidden,
    onFocusIds,
    onIsolateConnection,
    onHoverIds,
    onAddNote,
    measurement,
    measuring,
    measureError,
    previewActive,
    onResetPreview,
    exporting,
    onExportPart,
    onPrintPart,
  } = props;

  const isChecksMode =
    contextView === "checks" ||
    (tab === "connections" &&
      !connection &&
      selected.length === 0 &&
      !part &&
      !chosen);
  const isConnectionMode = Boolean(
    !isChecksMode && connection && selectedConnection && scene,
  );
  const isPairMode = Boolean(
    !isChecksMode && !isConnectionMode && selected.length === 2,
  );
  const isPartMode = Boolean(
    !isChecksMode && !isConnectionMode && !isPairMode && (chosen || part),
  );

  const railLabel = isChecksMode
    ? "CONTEXT · CHECKS"
    : isConnectionMode && selectedConnection
      ? `CONTEXT · ${selectedConnection.kind.toUpperCase()}`
      : isPairMode
        ? "CONTEXT · PAIR"
        : isPartMode
          ? part
            ? "CONTEXT · PART"
            : "CONTEXT · OBJECT"
          : "CONTEXT · ASSEMBLY";

  const hasClearable =
    contextView === "checks" ||
    selected.length > 0 ||
    Boolean(part) ||
    Boolean(selectedConnection);

  const related =
    scene && isPartMode ? relatedConnections(mechanics, selected) : [];
  const partFindings =
    mechanicalReport && isPartMode
      ? mechanicalReport.findings.filter((f) =>
          f.component_ids.some((id) => selected.includes(id)),
        )
      : [];
  const partFailedCount = partFindings.filter(
    (f) => f.status === "fail",
  ).length;

  const pairComponents = isPairMode
    ? selected
        .map((id) => scene?.components.find((c) => c.id === id))
        .filter((c): c is Snapshot["components"][number] => Boolean(c))
    : [];

  const assemblyEnvelope = scene ? sceneBounds(scene.components) : null;
  const assemblySize = assemblyEnvelope
    ? [
        assemblyEnvelope.max[0] - assemblyEnvelope.min[0],
        assemblyEnvelope.max[1] - assemblyEnvelope.min[1],
        assemblyEnvelope.max[2] - assemblyEnvelope.min[2],
      ]
    : null;
  const reportCounts = mechanicalReport
    ? findingCounts(mechanicalReport.findings)
    : null;
  const failedFindings =
    mechanicalReport?.findings.filter((f) => f.status === "fail") ?? [];

  const showPartFooter = Boolean(isPartMode && part);
  const receivers = (scene?.inserts ?? []).filter((row) =>
    chosen ? row.id === chosen.id : !part || row.part === part.name,
  );
  const inserts = scene && receivers.length > 0 && (
    <ContextSection
      id={isPartMode ? "part-inserts" : "assembly-inserts"}
      title="Heat-set inserts"
      defaultOpen={isPartMode}
      badge={receivers.reduce((sum, row) => sum + row.sites.length, 0)}
    >
      <InsertPanel
        key={JSON.stringify([scene.revision, chosen?.id, part?.name])}
        revision={scene.revision}
        receivers={receivers}
        onPick={chosen ? undefined : onPick}
      />
    </ContextSection>
  );

  return (
    <aside
      id="inspector-panel"
      className="inspector context-panel"
      hidden={!open}
    >
      <div className="panel-heading context-heading">
        <span className="context-heading-title">
          {canBack && (
            <button
              type="button"
              className="context-icon-btn"
              title="Back"
              aria-label="Back"
              onClick={onBack}
            >
              <ArrowLeft size={14} />
            </button>
          )}
          <span>{railLabel}</span>
        </span>
        <div className="context-heading-actions">
          <button
            type="button"
            className={`context-icon-btn${pinned ? " active" : ""}`}
            aria-label={pinned ? "Unpin context panel" : "Pin context panel"}
            aria-pressed={pinned}
            title={
              pinned
                ? "Pinned (stays open with no selection)"
                : "Auto-hide (opens on selection)"
            }
            onClick={onTogglePin}
          >
            {pinned ? <Pin size={13} /> : <PinOff size={13} />}
          </button>
          {hasClearable && (
            <button
              type="button"
              className="context-icon-btn"
              aria-label="Clear selection"
              title={
                contextView === "checks" ? "Close checks" : "Clear selection"
              }
              onClick={() => {
                if (contextView === "checks") onCloseChecks();
                else onClearSelection();
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      <div className="inspector-content context-body">
        {isChecksMode ? (
          <ValidationPanel
            report={mechanicalReport}
            scene={scene ?? undefined}
            busy={validating}
            error={validationError}
            onRun={onRunValidation}
            onPick={onShowFinding}
          />
        ) : isConnectionMode && connection && selectedConnection && scene ? (
          <div className="ctx-stack">
            <ConnectionInspector
              connection={connection}
              kind={selectedConnection.kind}
              scene={scene}
              report={mechanicalReport}
              onPick={(id) => onPick(id, false)}
              onShowFinding={onShowFinding}
              onSelect={onSelectConnection}
              onFocus={() =>
                onIsolateConnection(connection, selectedConnection.kind)
              }
              onFrame={() => onFocusIds(connectionIds(connection))}
              onHoverIds={onHoverIds}
              isolated={isIsolated(visibility, connectionIds(connection))}
            />
            {tab === "connections" && (
              <ContextSection
                id="connection-tab-checks"
                title="Assembly checks"
                badge={
                  reportCounts
                    ? reportCounts.failed > 0
                      ? `${reportCounts.failed} fail`
                      : `${reportCounts.passed} pass`
                    : undefined
                }
                defaultOpen={Boolean(mechanicalReport)}
                forceOpen={Boolean(mechanicalReport || validating)}
              >
                <ValidationPanel
                  report={mechanicalReport}
                  scene={scene}
                  busy={validating}
                  error={validationError}
                  onRun={onRunValidation}
                  onPick={onShowFinding}
                />
              </ContextSection>
            )}
          </div>
        ) : isPairMode ? (
          <div className="ctx-stack">
            <div className="ctx-entity-head">
              <h1>Clearance</h1>
              <div className="ctx-tag-strip">
                {pairComponents.map((c, idx) => (
                  <button
                    key={c.id}
                    type="button"
                    className="ctx-tag ctx-tag-btn"
                    title={c.id}
                    onMouseEnter={() => onHoverIds([c.id])}
                    onMouseLeave={() => onHoverIds([])}
                    onClick={() => onPick(c.id, false)}
                  >
                    <strong>{idx ? "B" : "A"}</strong> {title(c.name)}
                  </button>
                ))}
              </div>
            </div>

            {previewActive && (
              <button
                type="button"
                className="preview-measure-warning"
                onClick={onResetPreview}
              >
                <AlertTriangle size={13} />
                Return to installed pose
              </button>
            )}

            {measuring && (
              <p className="measurement-pending">
                <RefreshCw size={13} className="spin" />
                Measuring…
              </p>
            )}
            {measureError && <p className="inline-error">{measureError}</p>}

            {measurement && (
              <div
                className="measurement-result ctx-pair-hero"
                data-testid="measurement-result"
              >
                <div className="ctx-pair-hero-top">
                  <span>MINIMUM DISTANCE</span>
                  <span className="ctx-method-pill">
                    <Check size={11} />
                    {measurement.method === "native" ? "Native CAD" : "≈ Mesh"}
                  </span>
                </div>
                <strong>
                  {mm(measurement.minimum_mm)}
                  <small>mm</small>
                </strong>
                {measurement.minimum_mm < 0.000001 && (
                  <p
                    className="ctx-contact-note"
                    title="Minimum distance alone cannot distinguish contact from overlap."
                  >
                    Contact / overlap
                  </p>
                )}
                <div className="ctx-metric-strip">
                  {["ΔX", "ΔY", "ΔZ"].map((axis, i) => (
                    <div className="ctx-metric-cell" key={axis}>
                      <span>{axis}</span>
                      <strong>{mm(measurement.center_delta_mm[i])}</strong>
                    </div>
                  ))}
                </div>
                <dl className="ctx-inline-dl">
                  <dt>Bounding-box centres</dt>
                  <dd>{mm(measurement.center_distance_mm)} mm</dd>
                </dl>
              </div>
            )}

            <div className="ctx-quick-bar cols-2">
              <button
                type="button"
                className={`ctx-quick-btn${isIsolated(visibility, selected) ? " active" : ""}`}
                aria-pressed={isIsolated(visibility, selected)}
                title={
                  isIsolated(visibility, selected)
                    ? "Restore visibility"
                    : "Isolate pair"
                }
                onClick={() => onIsolate(selected)}
              >
                <Crosshair size={13} />
                Isolate pair
              </button>
              <button
                type="button"
                className="ctx-quick-btn"
                title="Frame pair (F)"
                onClick={() => onFocusIds(selected)}
              >
                <LocateFixed size={13} />
                Frame pair
              </button>
            </div>
          </div>
        ) : isPartMode ? (
          <div className="ctx-stack">
            <div className="ctx-entity-head">
              <span className="ctx-eyebrow">
                {part ? "CADKIT PART" : "ASSEMBLY OBJECT"}
              </span>
              <h1 title={part?.description}>
                {title(part?.name ?? chosen!.name)}
              </h1>
              <div className="ctx-tag-strip">
                <span className="ctx-tag accent">
                  {part?.material ?? chosen?.material}
                </span>
                <span className="ctx-tag">
                  {chosen?.geometry === "mesh"
                    ? "Mesh"
                    : chosen
                      ? "Native CAD"
                      : "Part definition"}
                </span>
                {part && <span className="ctx-tag">×{part.quantity}</span>}
                {partFailedCount > 0 && (
                  <span className="ctx-tag warn">{partFailedCount} fail</span>
                )}
              </div>
            </div>

            {chosen && (
              <div className="ctx-quick-bar cols-4">
                <button
                  type="button"
                  className="ctx-quick-btn"
                  title="Frame (F)"
                  aria-label="Frame"
                  onClick={() => onFocusIds([chosen.id])}
                >
                  <LocateFixed size={13} />
                  Frame
                </button>
                <button
                  type="button"
                  className={`ctx-quick-btn${isIsolated(visibility, selected) ? " active" : ""}`}
                  aria-pressed={isIsolated(visibility, selected)}
                  aria-label="Isolate"
                  title={
                    isIsolated(visibility, selected)
                      ? "Restore visibility"
                      : "Isolate"
                  }
                  onClick={() => onIsolate(selected)}
                >
                  <Crosshair size={13} />
                  Isolate
                </button>
                <button
                  type="button"
                  className="ctx-quick-btn"
                  title={hidden.has(chosen.id) ? "Show" : "Hide"}
                  aria-label={hidden.has(chosen.id) ? "Show" : "Hide"}
                  onClick={() => onToggleComponentHidden(chosen.id)}
                >
                  {hidden.has(chosen.id) ? (
                    <Eye size={13} />
                  ) : (
                    <EyeOff size={13} />
                  )}
                  {hidden.has(chosen.id) ? "Show" : "Hide"}
                </button>
                <button
                  type="button"
                  className="ctx-quick-btn"
                  title="Add note"
                  aria-label={`Annotate selected ${chosen.name}`}
                  onClick={() => onAddNote(chosen.id)}
                >
                  <MessageSquare size={13} />
                  Note
                </button>
              </div>
            )}

            {chosen && (
              <div className="ctx-metric-strip" aria-label="Installed bounds">
                {["X", "Y", "Z"].map((axis, i) => (
                  <div className="ctx-metric-cell" key={axis}>
                    <span>{axis} mm</span>
                    <strong>{chosen.size[i].toFixed(2)}</strong>
                  </div>
                ))}
              </div>
            )}

            {inserts}
            {part && (
              <ContextSection
                id="manufacturing"
                title="Manufacturing"
                badge={part.production ? "Production" : "Optional"}
                defaultOpen={true}
              >
                <div className="ctx-kv-grid">
                  <div className="ctx-kv">
                    <span>Group</span>
                    <strong>{title(part.group)}</strong>
                  </div>
                  <div className="ctx-kv">
                    <span>Volume</span>
                    <strong>
                      {chosen
                        ? `${(chosen.volume_mm3 / 1000).toFixed(2)} cm³`
                        : "—"}
                    </strong>
                  </div>
                  <div className="ctx-kv">
                    <span>Print rot</span>
                    <strong>
                      {part.print_rotation
                        .map((angle) => Number(angle.toFixed(2)))
                        .join("°, ")}
                      °
                    </strong>
                  </div>
                  <div className="ctx-kv">
                    <span>Quantity</span>
                    <strong>{part.quantity}</strong>
                  </div>
                  {part.print_frame && (
                    <div className="ctx-kv span-2">
                      <span>Print offset</span>
                      <strong>
                        X {part.print_frame.origin[0]} mm, Y{" "}
                        {part.print_frame.origin[1]} mm
                      </strong>
                    </div>
                  )}
                </div>
                {part.notes && (
                  <details className="part-notes">
                    <summary>Notes</summary>
                    <div className="annotation-markdown">
                      <AnnotationMarkdown text={part.notes} />
                    </div>
                  </details>
                )}
              </ContextSection>
            )}

            {related.length > 0 && (
              <ContextSection
                id="part-connections"
                title="Connections"
                badge={
                  <span className="ctx-badge-inline">
                    {related.some(({ kind, connection: c }) =>
                      connectionFindings(mechanicalReport, kind, c).some(
                        (f) => f.status === "fail",
                      ),
                    ) && <span className="ctx-pip fail" />}
                    {related.length}
                  </span>
                }
                defaultOpen={true}
                forceOpen={related.some(({ kind, connection: c }) =>
                  connectionFindings(mechanicalReport, kind, c).some(
                    (f) => f.status === "fail",
                  ),
                )}
              >
                <div className="ctx-conn-list">
                  {related.map(({ kind, connection: c }) => {
                    const findings = connectionFindings(
                      mechanicalReport,
                      kind,
                      c,
                    );
                    const hasFail = findings.some((f) => f.status === "fail");
                    const hasPass =
                      !hasFail && findings.some((f) => f.status === "pass");
                    return (
                      <button
                        key={`${kind}:${c.id}`}
                        type="button"
                        className="ctx-conn-row"
                        onMouseEnter={() => onHoverIds(connectionIds(c))}
                        onMouseLeave={() => onHoverIds([])}
                        onClick={() => {
                          onHoverIds([]);
                          onSelectConnection(kind, c.id);
                        }}
                      >
                        <ConnectionIcon kind={kind} size={13} />
                        <span className="ctx-conn-name">{c.name}</span>
                        {hasFail ? (
                          <span className="ctx-pip fail" aria-label="Failed" />
                        ) : hasPass ? (
                          <span className="ctx-pip ok" aria-label="Passed" />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </ContextSection>
            )}

            {partFindings.length > 0 && (
              <ContextSection
                id="part-findings"
                title="Checks"
                badge={
                  partFailedCount > 0
                    ? `${partFailedCount} fail`
                    : `${partFindings.length} ok`
                }
                defaultOpen={partFailedCount > 0}
                forceOpen={partFailedCount > 0}
              >
                <FindingList
                  findings={partFindings}
                  scene={scene ?? undefined}
                  onPick={onShowFinding}
                />
              </ContextSection>
            )}

            {chosen && (
              <ContextSection
                id="instance"
                title="Instance"
                badge={chosen.name}
                defaultOpen={false}
              >
                <div className="ctx-kv-grid">
                  <div className="ctx-kv span-2">
                    <span>Path</span>
                    <strong className="ctx-mono" title={chosen.id}>
                      {chosen.id}
                    </strong>
                  </div>
                  {!part && (
                    <div className="ctx-kv">
                      <span>Volume</span>
                      <strong>
                        {(chosen.volume_mm3 / 1000).toFixed(2)} cm³
                      </strong>
                    </div>
                  )}
                  <div className="ctx-kv">
                    <span>Z range</span>
                    <strong className="ctx-mono">
                      {chosen.bounds[0][2].toFixed(1)} …{" "}
                      {chosen.bounds[1][2].toFixed(1)}
                    </strong>
                  </div>
                </div>
              </ContextSection>
            )}
          </div>
        ) : scene ? (
          <div className="ctx-stack" aria-label="No selection">
            <div className="ctx-entity-head">
              <h1>{title(scene.project.name)}</h1>
              <div className="ctx-tag-strip">
                <span className="ctx-tag">
                  {scene.project.parts.length} parts
                </span>
                <span className="ctx-tag">
                  {scene.components.length} objects
                </span>
                {(scene.mechanics?.motion?.joints.length ?? 0) > 0 && (
                  <span className="ctx-tag">
                    {scene.mechanics!.motion!.joints.length} joints
                  </span>
                )}
              </div>
            </div>

            {assemblySize && (
              <div className="ctx-metric-strip" aria-label="Assembly bounds">
                {["W (X)", "D (Y)", "H (Z)"].map((axis, i) => (
                  <div className="ctx-metric-cell" key={axis}>
                    <span>{axis}</span>
                    <strong>{assemblySize[i].toFixed(1)}</strong>
                  </div>
                ))}
              </div>
            )}

            {inserts}
            <ContextSection
              id="assembly-checks"
              title="Checks"
              badge={
                validating
                  ? "Checking…"
                  : reportCounts
                    ? reportCounts.failed > 0
                      ? `${reportCounts.failed} fail`
                      : `${reportCounts.passed} pass`
                    : "Not run"
              }
              defaultOpen={true}
              forceOpen={(reportCounts?.failed ?? 0) > 0}
            >
              {reportCounts ? (
                <div className="ctx-checks-summary">
                  <div className="ctx-checks-pills">
                    <span className={reportCounts.failed ? "fail" : ""}>
                      <AlertTriangle size={12} />
                      {reportCounts.failed}
                    </span>
                    <span>
                      <CircleDashed size={12} />
                      {reportCounts.unverified}
                    </span>
                    <span className="ok">
                      <Check size={12} />
                      {reportCounts.passed}
                    </span>
                  </div>
                  <div className="ctx-checks-actions">
                    <button
                      type="button"
                      className="ctx-mini-btn"
                      onClick={onOpenChecks}
                    >
                      Details
                    </button>
                    <button
                      type="button"
                      className="ctx-mini-btn"
                      disabled={validating}
                      onClick={onRunValidation}
                    >
                      Re-run
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  className="ctx-quick-btn full"
                  disabled={validating}
                  onClick={() => {
                    onOpenChecks();
                    onRunValidation();
                  }}
                >
                  <ShieldCheck size={13} />
                  {validating ? "Checking…" : "Run checks"}
                </button>
              )}
              {failedFindings.length > 0 && (
                <div className="ctx-conn-list">
                  {failedFindings.slice(0, 4).map((finding) => (
                    <button
                      key={finding.id}
                      type="button"
                      className="ctx-conn-row"
                      onClick={() => onShowFinding(finding)}
                    >
                      <AlertTriangle size={12} className="ctx-warn-icon" />
                      <span className="ctx-conn-name">
                        {findingSubject(finding, scene)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </ContextSection>

            {scene.project.parameters.length > 0 && (
              <ContextSection
                id="assembly-parameters"
                title="Parameters"
                badge={scene.project.parameters.length}
                defaultOpen={true}
              >
                <ParameterGrid parameters={scene.project.parameters} />
              </ContextSection>
            )}
          </div>
        ) : (
          <div className="inspector-empty" aria-label="No selection">
            <span className="object-icon">
              <Crosshair size={20} />
            </span>
          </div>
        )}
      </div>

      {showPartFooter && part && (
        <div className="context-footer">
          <button
            type="button"
            className="export-button"
            title="Export STL and native STEP in print orientation"
            disabled={exporting}
            onClick={onExportPart}
          >
            <Download size={14} />
            {exporting ? "Exporting…" : "Export…"}
          </button>
          <button
            type="button"
            className="export-button primary"
            onClick={() => onPrintPart(part.name)}
          >
            <Printer size={14} />
            Print…
          </button>
        </div>
      )}
    </aside>
  );
}
