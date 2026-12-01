import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import GuidedPanel from "./GuidedPanel";

type OpenedFile = { path: string; target: string; content: string; syntax: "JSON" | "TOML" | null };

type ScanProgress = { scanId: string; visited: number; found: number };
type ScanResult = {
  files: { app: string; name: string; path: string; format: string; support: string; location: string }[];
  warnings: { inaccessible: number; outsideBoundary: number; nonUtf8Paths: number; invalidXdgPaths: number };
  cancelled: boolean;
  limited: boolean;
  visited: number;
};

function changedLines(before: string, after: string) {
  const oldLines = before.split("\n");
  const newLines = after.split("\n");
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++;
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }
  return { line: start + 1, before: oldLines.slice(start, oldEnd).join("\n"), after: newLines.slice(start, newEnd).join("\n") };
}

export default function App() {
  const [filePath, setFilePath] = useState("");
  const [loadedPath, setLoadedPath] = useState<string | null>(null);
  const [targetPath, setTargetPath] = useState<string | null>(null);
  const [content, setContent] = useState("");
  const [savedContent, setSavedContent] = useState("");
  const [backup, setBackup] = useState(true);
  const [syntax, setSyntax] = useState<OpenedFile["syntax"]>(null);
  const [validate, setValidate] = useState(true);
  const [backups, setBackups] = useState<string[]>([]);
  const [reviewing, setReviewing] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const hasUnsavedChanges = content !== savedContent;
  const [scanRunning, setScanRunning] = useState(false);
  const [includeSystem, setIncludeSystem] = useState(false);
  const [scanStarted, setScanStarted] = useState(false);
  const [scanCancelling, setScanCancelling] = useState(false);
  const [scanProgress, setScanProgress] = useState({ visited: 0, found: 0 });
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const activeScan = useRef<string | null>(null);
  const scanCounter = useRef(0);
  const dirtyRef = useRef(false);
  dirtyRef.current = hasUnsavedChanges;

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    Promise.resolve().then(() => getCurrentWindow().onCloseRequested((event) => {
      if (dirtyRef.current && !window.confirm("Discard unsaved changes and close?")) {
        event.preventDefault();
      }
    })).then((cleanup) => {
      if (active) unlisten = cleanup;
      else cleanup();
    }).catch((err) => setError(`Could not enable close confirmation: ${String(err)}`));
    return () => { active = false; unlisten?.(); };
  }, []);

  const handleLoad = async (path: string) => {
    if (hasUnsavedChanges) {
      setError("Save or discard your changes before opening another file.");
      return;
    }
    if (!path.trim()) {
      setError("Please enter a valid absolute file path.");
      return;
    }

    setIsLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const opened = await invoke<OpenedFile>("open_editor_file", {
        path,
      });
      setContent(opened.content);
      setSavedContent(opened.content);
      setLoadedPath(opened.path);
      setTargetPath(opened.target);
      setSyntax(opened.syntax ?? null);
      setValidate(true);
      setFilePath(opened.path);
      setReviewing(false);
      setBackups([]);
    } catch (err) {
      console.error("Load Error:", err);
      setError(String(err));
    } finally {
      setIsLoading(false);
    }
  };

  const handleScan = async () => {
    const scanId = `${Date.now()}-${++scanCounter.current}`;
    activeScan.current = scanId;
    setScanRunning(true);
    setScanStarted(false);
    setScanCancelling(false);
    setScanProgress({ visited: 0, found: 0 });
    setScanResult(null);
    setScanError(null);
    let unlisten: (() => void) | undefined;
    try {
      unlisten = await listen<ScanProgress>("scan-progress", ({ payload }) => {
        if (activeScan.current === payload.scanId) {
          setScanStarted(true);
          setScanProgress({ visited: payload.visited, found: payload.found });
        }
      });
      const result = await invoke<ScanResult>("scan_config_files", { scanId, includeSystem });
      if (activeScan.current === scanId) setScanResult(result);
    } catch (err) {
      console.error("Scan Error:", err);
      if (activeScan.current === scanId) {
        const message = String(err);
        setScanError(
          message.includes("Command scan_config_files not found")
            ? `${message}\nThe app's backend may be out of date or incompatible. Close the app and start a freshly rebuilt version.`
            : message,
        );
      }
    } finally {
      try {
        await unlisten?.();
      } catch (err) {
        console.error("Scan listener cleanup error:", err);
        setScanError((previous) => `${previous ? `${previous}\n` : ""}Could not remove scan listener: ${String(err)}`);
      }
      if (activeScan.current === scanId) {
        activeScan.current = null;
        setScanRunning(false);
      }
    }
  };

  const handleCancelScan = async () => {
    const scanId = activeScan.current;
    if (!scanId) return;
    setScanCancelling(true);
    try {
      await invoke("cancel_config_scan", { scanId });
    } catch (err) {
      console.error("Cancel Scan Error:", err);
      setScanError(`Could not cancel scan: ${String(err)}`);
      setScanCancelling(false);
    }
  };

  const handleSave = async () => {
    if (!loadedPath) {
      setError("Please load a file first.");
      return;
    }

    setIsLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const result = await invoke<{ backup: string | null }>("save_editor_file", { content, backup, validate: syntax !== null && validate });
      setSuccessMessage(result.backup ? `Saved. Backup: ${result.backup}` : "Configuration saved without a backup.");
      setSavedContent(content);
      setReviewing(false);
    } catch (err) {
      console.error("Save Error:", err);
      setError(String(err));
    } finally {
      try {
        setBackups(await invoke<string[]>("list_editor_backups"));
      } catch (err) {
        setError((previous) => `${previous ? `${previous}\n` : ""}Could not list session backups: ${String(err)}`);
      }
      setIsLoading(false);
    }
  };

  const handleReview = async () => {
    setError(null);
    if (syntax && validate) {
      setIsLoading(true);
      try {
        await invoke("validate_editor_content", { content });
      } catch (err) {
        setError(String(err));
        return;
      } finally {
        setIsLoading(false);
      }
    }
    setReviewing(true);
  };

  const handleBackup = async (path: string, action: "restore" | "delete") => {
    if (action === "delete" && !window.confirm(`Permanently remove this backup?\n${path}`)) return;
    if (action === "restore" && hasUnsavedChanges && !window.confirm("Replace your staged changes with this backup?")) return;
    setIsLoading(true);
    setError(null);
    try {
      if (action === "restore") {
        setContent(await invoke<string>("read_editor_backup", { path }));
        setReviewing(false);
        setSuccessMessage("Backup loaded as staged changes. Review and save to restore it.");
      } else {
        await invoke("delete_editor_backup", { path });
        setBackups(await invoke<string[]>("list_editor_backups"));
        setSuccessMessage("Backup removed.");
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setIsLoading(false);
    }
  };

  const handleDiscard = () => {
    setContent(savedContent);
    setReviewing(false);
    if (loadedPath) setFilePath(loadedPath);
    setError(null);
    setSuccessMessage(null);
  };

  const newlineStyle = content.includes("\r\n") || (!content.includes("\n") && savedContent.includes("\r\n")) ? "\r\n" : "\n";
  const mixedNewlines = /\r(?!\n)/.test(content) ||
    (content.includes("\r\n") && /(^|[^\r])\n/.test(content));
  const groups = new Map<string, ScanResult["files"]>();
  for (const file of scanResult?.files ?? []) {
    const group = groups.get(file.app) ?? [];
    group.push(file);
    groups.set(file.app, group);
  }
  const warningCount = scanResult
    ? Object.values(scanResult.warnings).reduce((sum, count) => sum + count, 0)
    : 0;

  return (
    <div style={styles.container}>
      {/* Header */}
      <header style={styles.header}>
        <div style={styles.logoContainer}>
          <span style={styles.logoIcon}>⚙️</span>
          <h1 style={styles.title}>Dotfile Customizer <span style={styles.badge}>MVP</span></h1>
        </div>
        <p style={styles.subtitle}>
          Find and edit configuration files on any Linux desktop.
        </p>
      </header>

      {/* Path Loader Section */}
      <section style={styles.section}>
        <div style={styles.inputGroup}>
          <label htmlFor="filePath" style={styles.label}>
            Absolute File Path
          </label>
          <div style={styles.inputWithButton}>
            <input
              id="filePath"
              type="text"
              placeholder="/home/user/.config/app-config.conf"
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              style={styles.textInput}
              disabled={isLoading}
            />
            <button
              onClick={() => handleLoad(filePath)}
              style={{
                ...styles.button,
                ...(isLoading || hasUnsavedChanges ? styles.buttonDisabled : styles.buttonPrimary),
              }}
              disabled={isLoading || hasUnsavedChanges}
            >
              {isLoading ? "Loading..." : "Load File"}
            </button>
          </div>
          <small style={styles.hint}>
            Enter a path or scan for configuration candidates below.
          </small>
        </div>
      </section>

      <section style={styles.section} aria-labelledby="scan-title">
        <div style={styles.scanHeader}>
          <h2 id="scan-title" style={styles.sectionTitle}>Find configuration files</h2>
          {scanRunning ? (
            <button onClick={handleCancelScan} disabled={!scanStarted || scanCancelling}
              style={{ ...styles.button, ...(!scanStarted || scanCancelling ? styles.buttonDisabled : styles.buttonPrimary) }}>
              {scanCancelling ? "Cancelling..." : "Cancel scan"}
            </button>
          ) : (
            <button onClick={handleScan} style={{ ...styles.button, ...styles.buttonPrimary }}>
              Scan for files
            </button>
          )}
        </div>
        <label style={styles.scanNotice}>
          <input type="checkbox" checked={includeSystem} disabled={scanRunning}
            onChange={(e) => setIncludeSystem(e.target.checked)} />
          {" "}Also include system files (/etc, usually need administrator rights to save)
        </label>
        <p style={styles.scanNotice}>
          Searches your home directory and standard user configuration locations
          (including Flatpak and Snap apps). Results may contain sensitive
          information. App names and editor compatibility
          are estimates; review files carefully before editing. Some files may not be found.
        </p>
        {scanRunning && <p role="status">Scanning: {scanProgress.visited} entries checked, {scanProgress.found} candidates found.</p>}
        {scanError && <p role="alert" style={styles.scanError}>{scanError}</p>}
        {scanResult && (
          <>
            <p role="status">
              {scanResult.cancelled ? "Scan cancelled; results are incomplete." : scanResult.limited ? "Scan reached its safety limit; results are incomplete." : warningCount ? "Scan finished with incomplete results." : "Scan finished."}
              {" "}{scanResult.files.length} candidates found in {scanResult.visited} entries.
            </p>
            {warningCount > 0 && (
              <p style={styles.scanNotice}>
                Skipped or inaccessible entries: {scanResult.warnings.inaccessible}; directory links outside scan boundaries: {scanResult.warnings.outsideBoundary};
                non-UTF-8 paths: {scanResult.warnings.nonUtf8Paths}; invalid XDG paths: {scanResult.warnings.invalidXdgPaths}.
              </p>
            )}
            {hasUnsavedChanges && <p style={styles.unsavedWarning}>Save or discard changes before opening a different file.</p>}
            {scanResult.files.length === 0 ? (
              <p>No configuration candidates found. You can still enter a path manually.</p>
            ) : (
              <div style={styles.resultList}>
                {[...groups].map(([app, files]) => (
                  <div key={app} style={styles.resultGroup}>
                    <h3 style={styles.resultTitle}>{app}</h3>
                    <ul style={styles.resultItems}>
                      {files.map((file) => (
                        <li key={file.path}>
                          <button
                            onClick={() => handleLoad(file.path)}
                            disabled={isLoading || hasUnsavedChanges}
                            style={{ ...styles.resultButton, ...(isLoading || hasUnsavedChanges ? styles.buttonDisabled : {}) }}
                          >
                            <strong>{file.name}</strong> <span style={styles.resultPath}>— {file.format}; {file.support}; {file.location} ({file.path})</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </section>

      {/* Status Messages */}
      {error && (
        <div role="alert" style={styles.errorAlert}>
          <div style={styles.alertHeader}>
            <strong>⚠️ Action could not be completed</strong>
          </div>
          <div style={styles.alertBody}>{error}</div>
        </div>
      )}

      {successMessage && (
        <div role="status" style={styles.successAlert}>
          <strong>✓ Success:</strong> {successMessage}
        </div>
      )}

      <section style={styles.section}>
        <div style={styles.formHeader}>
          <h2 style={styles.sectionTitle}>Advanced text editor</h2>
        </div>
        {loadedPath && <p style={styles.loadedPath}>Loaded: {loadedPath}</p>}
        {targetPath && loadedPath !== targetPath && <p style={styles.loadedPath}>Resolved target: {targetPath}</p>}
        {!loadedPath ? (
          <div style={styles.emptyState}>
            <p>No configuration loaded yet.</p>
            <p style={{ fontSize: "0.9rem", color: "#7f8c8d" }}>
              Enter an absolute path above and click <strong>Load File</strong>.
            </p>
          </div>
        ) : (
          <>
            <GuidedPanel key={loadedPath} path={loadedPath} content={content} disabled={isLoading || mixedNewlines}
              onChange={(updated) => { setContent(updated); setReviewing(false); setError(null); }}
              onError={setError} onBusyChange={setIsLoading} />
            <p style={styles.scanNotice}>Editing shell or system configuration can affect your machine. Syntax checks do not verify application settings or guarantee safety.</p>
            {syntax ? <label><input type="checkbox" checked={validate} disabled={isLoading}
              onChange={(e) => { setValidate(e.target.checked); setReviewing(false); }} /> Validate {syntax} syntax before saving</label>
              : <p style={styles.scanNotice}>No syntax validation is available for this file; advanced editing is unvalidated.</p>}
            {mixedNewlines && <p role="alert">This file has mixed or unsupported line endings and is read-only to avoid altering them.</p>}
            <label htmlFor="source">File contents</label>
            <textarea id="source" value={content.replace(/\r\n/g, "\n")}
              onChange={(e) => { setContent(e.target.value.replace(/\n/g, newlineStyle)); setReviewing(false); }}
              readOnly={mixedNewlines} disabled={isLoading}
              style={{ ...styles.kvInput, minHeight: "24rem", resize: "vertical", display: "block", marginTop: "0.5rem" }} />
          </>
        )}
      </section>

      {loadedPath && (
        <footer style={styles.footer}>
          {hasUnsavedChanges && (
            <>
              <span style={styles.unsavedWarning}>⚠️ You have unsaved changes</span>
              <button onClick={handleDiscard} disabled={isLoading}
                style={{ ...styles.button, ...(isLoading ? styles.buttonDisabled : styles.buttonSecondary) }}>
                Discard changes
              </button>
            </>
          )}
          {backups.length > 0 && <section style={styles.section}>
            <h2 style={styles.sectionTitle}>Backups from this session</h2>
            <p>Restore stages the backup for review; it does not immediately write the file. Backups from earlier sessions remain on disk and can be opened manually.</p>
            <ul>{backups.map((path) => <li key={path} style={{ overflowWrap: "anywhere", marginBottom: "0.75rem" }}>
              {path}{" "}<button disabled={isLoading} onClick={() => handleBackup(path, "restore")}>Restore</button>{" "}
              <button disabled={isLoading} onClick={() => handleBackup(path, "delete")}>Remove</button>
            </li>)}</ul>
          </section>}
          <button
            onClick={handleReview}
            style={{
              ...styles.button,
              ...styles.buttonSave,
              ...(isLoading || !hasUnsavedChanges ? styles.buttonDisabled : {}),
            }}
            disabled={isLoading || !hasUnsavedChanges}
          >
            Review changes
          </button>
        </footer>
      )}
      {reviewing && hasUnsavedChanges && (() => {
        const changes = changedLines(savedContent, content);
        return <section style={styles.section} aria-labelledby="review-title">
          <h2 id="review-title" style={styles.sectionTitle}>Review before saving</h2>
          <p>Changes beginning near line {changes.line}. {syntax && validate ? `${syntax} syntax checked; application behavior is not validated.` : "Syntax is not validated."}</p>
          <p>Final newline: before {savedContent.endsWith("\n") ? "present" : "absent"}; after {content.endsWith("\n") ? "present" : "absent"}.</p>
          <strong>Before</strong>
          <pre style={{ ...styles.formContainer, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{changes.before || "(empty)"}</pre>
          <strong>After</strong>
          <pre style={{ ...styles.formContainer, whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{changes.after || "(empty)"}</pre>
          <label><input type="checkbox" checked={backup} onChange={(e) => setBackup(e.target.checked)} /> Create a private backup before saving</label>
          <p style={styles.scanNotice}>Backups contain the same potentially sensitive data and are stored beside the target until you remove them. {backup ? "" : "Backup is disabled."}</p>
          <p style={styles.scanNotice}>The target application may still reject this configuration. System or sensitive files can affect your machine.</p>
          <button onClick={handleSave} disabled={isLoading} style={{ ...styles.button, ...styles.buttonSave }}>Confirm save</button>{" "}
          <button onClick={() => setReviewing(false)} disabled={isLoading} style={{ ...styles.button, ...styles.buttonSecondary }}>Cancel</button>
        </section>;
      })()}
    </div>
  );
}

// Breeze Dark Style Colors and Layout Styles
const styles = {
  container: {
    display: "flex",
    flexDirection: "column" as const,
    gap: "1.5rem",
    paddingBottom: "4rem",
  },
  header: {
    borderBottom: "1px solid #4d5052",
    paddingBottom: "1rem",
  },
  logoContainer: {
    display: "flex",
    alignItems: "center",
    gap: "0.75rem",
  },
  logoIcon: {
    fontSize: "2rem",
  },
  title: {
    fontSize: "1.75rem",
    fontWeight: "bold",
    margin: 0,
    color: "#fcfcfc",
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
  },
  badge: {
    fontSize: "0.75rem",
    background: "#3daee9",
    color: "#ffffff",
    padding: "0.15rem 0.4rem",
    borderRadius: "4px",
    textTransform: "uppercase" as const,
  },
  subtitle: {
    color: "#bdc3c7",
    margin: "0.25rem 0 0 0",
    fontSize: "0.95rem",
  },
  section: {
    background: "#2a2e32",
    borderRadius: "6px",
    padding: "1.5rem",
    border: "1px solid #4d5052",
  },
  inputGroup: {
    display: "flex",
    flexDirection: "column" as const,
    gap: "0.5rem",
  },
  label: {
    fontSize: "0.9rem",
    fontWeight: "600",
    color: "#3daee9",
  },
  inputWithButton: {
    display: "flex",
    gap: "0.75rem",
  },
  textInput: {
    flex: 1,
    background: "#232629",
    border: "1px solid #4d5052",
    borderRadius: "4px",
    padding: "0.6rem 0.8rem",
    color: "#fcfcfc",
    fontSize: "0.95rem",
    fontFamily: "monospace",
    outline: "none",
    transition: "border-color 0.2s",
    boxShadow: "inset 0 1px 3px rgba(0,0,0,0.2)",
  },
  button: {
    cursor: "pointer",
    padding: "0.6rem 1.2rem",
    borderRadius: "4px",
    border: "none",
    fontWeight: "600",
    fontSize: "0.95rem",
    transition: "background-color 0.2s, transform 0.1s",
    outline: "none",
  },
  buttonPrimary: {
    background: "#3daee9",
    color: "#ffffff",
    ":hover": {
      background: "#1d99f3",
    },
  },
  buttonDisabled: {
    background: "#4d5052",
    color: "#7f8c8d",
    cursor: "not-allowed",
  },
  buttonSecondary: {
    background: "#4d5052",
    color: "#fcfcfc",
  },
  scanHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "1rem",
    flexWrap: "wrap" as const,
  },
  scanNotice: {
    color: "#bdc3c7",
    fontSize: "0.9rem",
  },
  scanError: {
    color: "#f9ebeb",
  },
  resultList: {
    maxHeight: "360px",
    overflowY: "auto" as const,
    border: "1px solid #4d5052",
    borderRadius: "4px",
  },
  resultGroup: {
    padding: "0.75rem",
    borderBottom: "1px solid #4d5052",
  },
  resultTitle: {
    margin: "0 0 0.4rem",
    fontSize: "1rem",
    color: "#fcfcfc",
  },
  resultItems: {
    listStyle: "none",
    padding: 0,
    margin: 0,
  },
  resultButton: {
    display: "block",
    width: "100%",
    textAlign: "left" as const,
    padding: "0.4rem",
    color: "#fcfcfc",
    background: "transparent",
    border: 0,
    cursor: "pointer",
    overflowWrap: "anywhere" as const,
  },
  resultPath: {
    color: "#bdc3c7",
    fontFamily: "monospace",
    fontSize: "0.85rem",
  },
  loadedPath: {
    color: "#bdc3c7",
    fontSize: "0.85rem",
    overflowWrap: "anywhere" as const,
  },
  hint: {
    color: "#7f8c8d",
    fontSize: "0.8rem",
    marginTop: "0.25rem",
  },
  errorAlert: {
    background: "#3a1515",
    borderLeft: "4px solid #ed1515",
    borderRadius: "4px",
    padding: "1rem",
    color: "#f9ebeb",
  },
  alertHeader: {
    marginBottom: "0.25rem",
  },
  alertBody: {
    fontSize: "0.9rem",
    whiteSpace: "pre-wrap" as const,
    fontFamily: "monospace",
  },
  successAlert: {
    background: "#153a1a",
    borderLeft: "4px solid #11d116",
    borderRadius: "4px",
    padding: "1rem",
    color: "#ebf9ec",
    fontSize: "0.95rem",
  },
  formHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: "1rem",
    borderBottom: "1px solid #4d5052",
    paddingBottom: "0.5rem",
  },
  sectionTitle: {
    fontSize: "1.1rem",
    fontWeight: "bold",
    margin: 0,
    color: "#fcfcfc",
  },
  statsBadge: {
    fontSize: "0.8rem",
    color: "#bdc3c7",
    background: "#232629",
    padding: "0.2rem 0.5rem",
    borderRadius: "4px",
  },
  emptyState: {
    display: "flex",
    flexDirection: "column" as const,
    alignItems: "center",
    justifyContent: "center",
    padding: "3rem 1rem",
    color: "#bdc3c7",
    textAlign: "center" as const,
    gap: "0.25rem",
  },
  formContainer: {
    display: "flex",
    flexDirection: "column" as const,
    gap: "0.4rem",
    background: "#232629",
    padding: "1rem",
    borderRadius: "6px",
    maxHeight: "450px",
    overflowY: "auto" as const,
    border: "1px solid #4d5052",
  },
  commentLine: {
    color: "#7f8c8d",
    fontFamily: "monospace",
    fontSize: "0.85rem",
    fontStyle: "italic",
    padding: "0.1rem 0",
    whiteSpace: "pre-wrap" as const,
  },
  emptyLine: {
    height: "0.75rem",
  },
  kvRow: {
    display: "flex",
    alignItems: "center",
    gap: "1rem",
    padding: "0.3rem 0",
    borderBottom: "1px solid rgba(255,255,255,0.03)",
  },
  kvLabelContainer: {
    flex: "0 0 200px",
    maxWidth: "250px",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap" as const,
  },
  kvLabel: {
    fontFamily: "monospace",
    fontSize: "0.9rem",
    fontWeight: "bold",
    color: "#fcfcfc",
  },
  kvValueContainer: {
    flex: 1,
  },
  kvInput: {
    width: "100%",
    boxSizing: "border-box" as const,
    background: "#2a2e32",
    border: "1px solid #4d5052",
    borderRadius: "4px",
    padding: "0.4rem 0.6rem",
    color: "#fcfcfc",
    fontFamily: "monospace",
    fontSize: "0.9rem",
    outline: "none",
    transition: "border-color 0.2s",
    ":focus": {
      borderColor: "#3daee9",
    },
  },
  footer: {
    display: "flex",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: "1.5rem",
    background: "#2a2e32",
    padding: "1rem 1.5rem",
    borderRadius: "6px",
    border: "1px solid #4d5052",
  },
  unsavedWarning: {
    color: "#e67e22",
    fontSize: "0.9rem",
    fontWeight: "600",
  },
  buttonSave: {
    background: "#27ae60",
    color: "#ffffff",
    ":hover": {
      background: "#2ecc71",
    },
  },
};
