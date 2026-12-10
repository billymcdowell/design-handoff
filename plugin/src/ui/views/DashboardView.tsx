import type { Project } from "../../types"

export function DashboardView(props: {
  projects: Project[]
  loadingProjects: boolean
  selectedProjectId: string
  setSelectedProjectId: (v: string) => void
  selectionCount: number
  duplicateNames: string[]
  displayName: string
  canPublish: boolean
  isPublishing: boolean
  isExporting: boolean
  isSyncingComponents: boolean
  foundationsNote: string | null
  componentsNote: string | null
  onPublish: () => void
  onExportFoundational: () => void
  onSyncComponents: () => void
  onLogout: () => void
}) {
  const {
    projects,
    loadingProjects,
    selectedProjectId,
    setSelectedProjectId,
    selectionCount,
    duplicateNames,
    displayName,
    canPublish,
    isPublishing,
    isExporting,
    isSyncingComponents,
    foundationsNote,
    componentsNote,
    onPublish,
    onExportFoundational,
    onSyncComponents,
    onLogout,
  } = props

  const selectedProject = projects.find((p) => p.id === selectedProjectId)
  const hasDuplicateNames = duplicateNames.length > 0
  const publishDisabled =
    !canPublish ||
    selectionCount === 0 ||
    hasDuplicateNames ||
    !selectedProjectId ||
    isPublishing
  const foundationalDisabled = !canPublish || isExporting || isSyncingComponents
  const componentsDisabled = !canPublish || isExporting || isSyncingComponents

  return (
    <div className="view">
      <div className="row between">
        <h1>Publish to Design Handoff</h1>
      </div>

      {!canPublish && (
        <div className="error small">
          This account is read-only (developer). Ask an admin to set your role
          to designer to publish.
        </div>
      )}

      <div>
        <label htmlFor="project">Select Project</label>
        {loadingProjects ? (
          <p className="small">Loading projects...</p>
        ) : projects.length === 0 ? (
          <p className="small">
            No projects available. Create one in the dashboard first.
          </p>
        ) : (
          <select
            id="project"
            value={selectedProjectId}
            onChange={(e) => setSelectedProjectId(e.target.value)}
          >
            <option value="">-- Choose a project --</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        )}
        {selectedProject && (
          <p className="small muted" style={{ marginTop: 6 }}>
            Screens in this project: {selectedProject.frameCount}
          </p>
        )}
      </div>

      <div className="card center">
        {selectionCount === 0 ? (
          <p className="small">Select a frame to publish</p>
        ) : hasDuplicateNames ? (
          <p className="small error">
            {duplicateNames.length === 1 ? (
              <>
                The frame name{" "}
                <strong>&ldquo;{duplicateNames[0] || "(unnamed)"}&rdquo;</strong>{" "}
                is used more than once. Rename frames so each name is unique
                before publishing.
              </>
            ) : (
              <>
                These frame names are used more than once:{" "}
                <strong>
                  {duplicateNames.map((name, index) => (
                    <span key={`${name}-${index}`}>
                      {index > 0 ? ", " : null}
                      &ldquo;{name || "(unnamed)"}&rdquo;
                    </span>
                  ))}
                </strong>
                . Rename frames so each name is unique before publishing.
              </>
            )}
          </p>
        ) : (
          <p className="small">{selectionCount} frame(s) selected</p>
        )}
      </div>

      <button className="primary" disabled={publishDisabled} onClick={onPublish}>
        {isPublishing ? "Publishing…" : "Publish"}
      </button>
      <button disabled={foundationalDisabled} onClick={onExportFoundational}>
        {isExporting ? "Syncing foundations…" : "Sync foundations"}
      </button>
      <p className="small muted">
        Mirrors this Figma file’s local variables &amp; styles into your shared
        foundations. Sync other files separately — each file keeps its own
        slice.
      </p>
      {foundationsNote && <p className="small">{foundationsNote}</p>}

      <button disabled={componentsDisabled} onClick={onSyncComponents}>
        {isSyncingComponents ? "Syncing components…" : "Sync components"}
      </button>
      <p className="small muted">
        Mirrors this file’s local components &amp; component sets into your
        shared Components catalog (previews + variants). Sync library files
        here.
      </p>
      {componentsNote && <p className="small">{componentsNote}</p>}

      <div className="spacer" />
      <div className="row between small muted">
        <span title={displayName}>Signed in as {displayName}</span>
        <button className="linkbtn" onClick={onLogout}>
          Sign out
        </button>
      </div>
    </div>
  )
}
