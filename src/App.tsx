import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import GuidedPanel from "./GuidedPanel";
import { describeFile, type FileHelp, type FileInfo } from "./fileHelp";
import { lookupSettingHelp, type SettingHelp } from "./settingHelp";
import SettingsPanel from "./SettingsPanel";
import ConfigImportDialog from "./ConfigImportDialog";
import { emptyConfig, validateConfig, type AppConfig, type ConfigView } from "./appConfig";

type OpenedFile = { path: string; target: string; content: string; syntax: "JSON" | "TOML" | null };
type Tab = "opening" | "manual" | "scanner" | "settings" | "editor";
const tabs: { id: Tab; label: string }[] = [
  { id: "opening", label: "Opening" },
  { id: "manual", label: "Manual path" },
  { id: "scanner", label: "File scanner" },
  { id: "settings", label: "App settings" },
  { id: "editor", label: "File editor" },
];

type ScanProgress = { scanId: string; visited: number; found: number };
type ScanResult = {
  files: { app: string; name: string; path: string; format: string; support: string; location: string }[];
  warnings: { inaccessible: number; outsideBoundary: number; nonUtf8Paths: number; invalidXdgPaths: number };
  cancelled: boolean;
  limited: boolean;
  visited: number;
};

function providerOf(app: string) {
  return app.split(/[_-]/)[0] || app;
}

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

const SOURCE_LINE_HEIGHT = 20;
const SOURCE_PADDING = 8;
const HOVER_DELAY_MS = 300;

export default function App() {
  const [appConfig, setAppConfig] = useState<AppConfig>(emptyConfig);
  const [configPath, setConfigPath] = useState<string | null>(null);
  const [configError, setConfigError] = useState<string | null>(null);
  const [configBusy, setConfigBusy] = useState(false);
  const [configReady, setConfigReady] = useState(false);
  const [configRevision, setConfigRevision] = useState(0);
  const [importTarget, setImportTarget] = useState<{ filename?: string } | null>(null);
  const [scanNeedsRefresh, setScanNeedsRefresh] = useState(false);
  const [activeTab, setActiveTab] = useState<Tab>("opening");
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
  const [hoverHelp, setHoverHelp] = useState<{ help: SettingHelp; x: number; y: number } | null>(null);
  const [fileHelp, setFileHelp] = useState<{ help: FileHelp; x: number; y: number } | null>(null);
  const hoverTimer = useRef<number | undefined>(undefined);
  const hoverRequest = useRef(0);
  const hoverLine = useRef(-1);

  const hideHelp = () => {
    window.clearTimeout(hoverTimer.current);
    hoverRequest.current++;
    hoverLine.current = -1;
    setHoverHelp(null);
  };
  const showFileHelp = (file: FileInfo, event: React.MouseEvent) => {
    if (fileHelp?.help.title === file.name && fileHelp.help.app === file.app && event.type === "mousemove") return;
    const { clientX, clientY } = event;
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => setFileHelp({ help: describeFile(file, appConfig), x: clientX + 12, y: clientY + 16 }), HOVER_DELAY_MS);
  };
  const hideFileHelp = () => {
    window.clearTimeout(hoverTimer.current);
    setFileHelp(null);
  };
  const handleSourceHover = (event: React.MouseEvent<HTMLTextAreaElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const line = Math.floor((event.clientY - box.top - SOURCE_PADDING + event.currentTarget.scrollTop) / SOURCE_LINE_HEIGHT);
    if (line === hoverLine.current) return;
    hideHelp();
    hoverLine.current = line;
    const { clientX, clientY } = event;
    // Ignore documentation that arrives after the pointer has moved elsewhere.
    const request = hoverRequest.current;
    const text = content.replace(/\r\n/g, "\n");
    hoverTimer.current = window.setTimeout(async () => {
      const help = await lookupSettingHelp(loadedPath ?? "", text, line, appConfig);
      if (help && request === hoverRequest.current) setHoverHelp({ help, x: clientX + 12, y: clientY + 16 });
    }, HOVER_DELAY_MS);
  };
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const hasUnsavedChanges = content !== savedContent;
  const [scanRunning, setScanRunning] = useState(false);
  const [includeSystem, setIncludeSystem] = useState(false);
  const [scanStarted, setScanStarted] = useState(false);
  const [scanCancelling, setScanCancelling] = useState(false);
  const [scanProgress, setScanProgress] = useState({ visited: 0, found: 0 });
  const [scanResult, setScanResult] = useState<ScanResult | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scanQuery, setScanQuery] = useState("");
  const [readyOnly, setReadyOnly] = useState(false);
  const [collapsedApps, setCollapsedApps] = useState<Set<string>>(new Set());
  const activeScan = useRef<string | null>(null);
  const scanCounter = useRef(0);
  const focusTab = useRef<Tab | null>(null);
  const focusScanAfterImport = useRef(false);
  const dirtyRef = useRef(false);
  dirtyRef.current = hasUnsavedChanges;

  const loadAppConfig = async (reload = false) => {
    setConfigBusy(true);
    setConfigReady(false);
    setConfigError(null);
    try {
      const result = await invoke<ConfigView>(reload ? "reload_app_config" : "load_app_config");
      validateConfig(result.config);
      setAppConfig(result.config);
      setConfigPath(result.path);
      setConfigRevision((revision) => revision + 1);
      setConfigReady(true);
      if (reload) setScanNeedsRefresh(true);
    } catch (error) {
      setConfigError(`Could not load DotTinker settings: ${String(error)}`);
    } finally {
      setConfigBusy(false);
    }
  };
  useEffect(() => { void loadAppConfig(); }, []);

  useEffect(() => {
    if (focusTab.current === activeTab) {
      document.getElementById(activeTab === "opening" ? "opening-title" : `tab-${activeTab}`)?.focus();
      focusTab.current = null;
    }
  }, [activeTab]);

  useEffect(() => {
    if (!importTarget && focusScanAfterImport.current) {
      document.getElementById("scan-start")?.focus();
      focusScanAfterImport.current = false;
    }
  }, [importTarget]);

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
      selectTab("editor");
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
      if (activeScan.current === scanId) {
        setScanResult(result);
        setScanNeedsRefresh(false);
      }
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
  const query = scanQuery.trim().toLowerCase();
  const matchingFiles = (scanResult?.files ?? []).filter((file) =>
    (!readyOnly || file.support === "guided options") &&
    (!query || [file.app, file.name, file.path, file.format, file.support, file.location].some((v) => v.toLowerCase().includes(query))));
  const providers = new Map<string, Map<string, ScanResult["files"]>>();
  for (const file of matchingFiles) {
    const provider = providerOf(file.app);
    const apps = providers.get(provider) ?? new Map<string, ScanResult["files"]>();
    const group = apps.get(file.app) ?? [];
    group.push(file);
    apps.set(file.app, group);
    providers.set(provider, apps);
  }
  const toggleGroup = (key: string) => setCollapsedApps((prev) => {
    const next = new Set(prev);
    if (!next.delete(key)) next.add(key);
    return next;
  });
  const renderApp = (app: string, files: ScanResult["files"]) => {
    const key = `a:${app}`;
    const collapsed = collapsedApps.has(key);
    return (
      <div key={key}>
        <h4 style={styles.resultTitle}>
          <button aria-expanded={!collapsed} onClick={() => toggleGroup(key)} style={styles.groupToggle}>
            {collapsed ? "▸" : "▾"} {app} ({files.length})
          </button>
        </h4>
        {!collapsed && <ul style={styles.resultItems}>
          {files.map((file) => (
            <li key={file.path} onMouseEnter={(e) => showFileHelp(file, e)} onMouseLeave={hideFileHelp}>
              <button
                className="result-button"
                onClick={() => handleLoad(file.path)}
                disabled={isLoading || hasUnsavedChanges}
                style={{ ...styles.resultButton, ...(isLoading || hasUnsavedChanges ? styles.buttonDisabled : {}) }}
              >
                <strong>{file.name}</strong> <span style={styles.resultPath}>— {file.format}; {file.support}; {file.location} ({file.path})</span>
              </button>
              {file.support !== "guided options" && <button type="button" disabled={!configReady || scanNeedsRefresh || scanRunning}
                onClick={() => { hideFileHelp(); setImportTarget({ filename: file.name }); }}>
                Add guided support for {file.name}
              </button>}
            </li>
          ))}
        </ul>}
      </div>
    );
  };
  const warningCount = scanResult
    ? Object.values(scanResult.warnings).reduce((sum, count) => sum + count, 0)
    : 0;
  const selectTab = (tab: Tab) => {
    hideHelp();
    hideFileHelp();
    if (tab !== activeTab) focusTab.current = tab;
    setActiveTab(tab);
  };
  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next: number;
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % tabs.length; break;
      case "ArrowLeft": next = (index + tabs.length - 1) % tabs.length; break;
      case "Home": next = 0; break;
      case "End": next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    selectTab(tabs[next].id);
  };

  return (
    <main style={styles.container}>
      {/* Header */}
      <header style={styles.header}>
        <div style={styles.logoContainer}>
          <span className="brand-mark" aria-hidden="true">~/</span>
          <div>
            <h1 style={styles.title}>DotTinker</h1>
          </div>
        </div>
      </header>

      <nav className="tabs" role="tablist" aria-label="Workspace" hidden={activeTab === "opening"}>
        {tabs.map((tab, index) => (
          <button key={tab.id} id={`tab-${tab.id}`} role="tab"
            aria-selected={activeTab === tab.id} aria-controls={`panel-${tab.id}`}
            tabIndex={activeTab === tab.id ? 0 : -1}
            onClick={() => selectTab(tab.id)} onKeyDown={(event) => handleTabKeyDown(event, index)}>
            {tab.label}
          </button>
        ))}
      </nav>

      <div role="tabpanel" id="panel-opening" aria-labelledby="opening-title" hidden={activeTab !== "opening"}>
        <section className="opening-intro">
          <h2 id="opening-title" tabIndex={-1}>A clearer way to edit your configuration</h2>
          <p>Find a configuration file, make changes with guided options or the text editor, and review them before saving.</p>
        </section>
        <section className="opening-section" aria-labelledby="opening-navigation">
          <h3 id="opening-navigation">Choose where to start</h3>
          <nav className="opening-menu" aria-label="Getting started">
            <button type="button" onClick={() => selectTab("manual")}>
              <strong>Manual path</strong>
              <span>Open a file when you already know its absolute path.</span>
            </button>
            <button type="button" onClick={() => selectTab("scanner")}>
              <strong>File scanner</strong>
              <span>Search common configuration locations and choose a file from the results.</span>
            </button>
            <button type="button" onClick={() => selectTab("editor")}>
              <strong>File editor</strong>
              <span>{loadedPath ? "Return to your open file and review your changes." : "View the editor and its guided settings."}</span>
            </button>
            <button type="button" onClick={() => selectTab("settings")}>
              <strong>App settings</strong>
              <span>Export and import configuration definitions with your own AI agent.</span>
            </button>
          </nav>
          {loadedPath && <p className="opening-current">Open file: {loadedPath}{hasUnsavedChanges ? " (unsaved changes)" : ""}</p>}
        </section>
        <section className="opening-section" aria-labelledby="opening-tips">
          <h3 id="opening-tips">Before you save</h3>
          <p>Review the preview before saving. Private backups are enabled by default, and files are opened without elevated permissions.</p>
        </section>
      </div>

      <div role="tabpanel" id="panel-settings" aria-labelledby="tab-settings" hidden={activeTab !== "settings"}>
        {configError && <p role="alert">{configError}</p>}
        {configPath !== null && <button type="button" disabled={configBusy || scanRunning} onClick={() => {
          void loadAppConfig(true);
        }}>Reload app settings from disk</button>}
        {configPath === null
          ? <div><p>{configBusy ? "Loading app settings..." : "App settings are unavailable."}</p>
            {!configBusy && <button type="button" onClick={() => void loadAppConfig(true)}>Retry loading app settings</button>}</div>
          : <SettingsPanel path={configPath} busy={configBusy || !configReady || scanRunning}
              onExtend={() => setImportTarget({})} />}
      </div>

      {configError && activeTab !== "settings" && <p role="alert">{configError} Open App settings for details.</p>}

      {/* Path Loader Section */}
      <div role="tabpanel" id="panel-manual" aria-labelledby="tab-manual" hidden={activeTab !== "manual"}>
      <section style={styles.section} aria-labelledby="open-title">
        <div className="section-heading">
          <div>
            <h2 id="open-title" style={styles.sectionTitle}>Open a configuration</h2>
          </div>
        </div>
        <form style={styles.inputGroup} onSubmit={(event) => { event.preventDefault(); void handleLoad(filePath); }}>
          <label htmlFor="filePath" style={styles.label}>
            Absolute File Path
          </label>
          <div className="path-input-row" style={styles.inputWithButton}>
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
              type="submit"
              style={{
                ...styles.button,
                ...(isLoading || hasUnsavedChanges ? styles.buttonDisabled : styles.buttonPrimary),
              }}
              disabled={isLoading || hasUnsavedChanges}
            >
              {isLoading ? "Loading..." : "Load File"}
            </button>
          </div>
        </form>
        {hasUnsavedChanges && <p style={styles.unsavedWarning}>Save or discard changes before opening a different file.</p>}
      </section>
      </div>

      <div role="tabpanel" id="panel-scanner" aria-labelledby="tab-scanner" hidden={activeTab !== "scanner"}>
      <section style={styles.section} aria-labelledby="scan-title">
        <div style={styles.scanHeader}>
          <div>
            <h2 id="scan-title" style={styles.sectionTitle}>Find configuration files</h2>
          </div>
          {scanRunning ? (
            <button onClick={handleCancelScan} disabled={!scanStarted || scanCancelling}
              style={{ ...styles.button, ...(!scanStarted || scanCancelling ? styles.buttonDisabled : styles.buttonPrimary) }}>
              {scanCancelling ? "Cancelling..." : "Cancel scan"}
            </button>
          ) : (
            <button id="scan-start" onClick={handleScan} disabled={!configReady} style={{ ...styles.button, ...styles.buttonPrimary }}>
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
          Searches standard user configuration locations, including Flatpak and Snap.
          Results may contain sensitive information; names and compatibility are estimates,
          and some files may be missed.
        </p>
        {scanRunning && <p role="status">Scanning: {scanProgress.visited} entries checked, {scanProgress.found} candidates found.</p>}
        {scanNeedsRefresh && <p role="status">Configuration changed. Scan again to refresh support labels and actions.</p>}
        {scanError && <p role="alert" style={styles.scanError}>{scanError}</p>}
        {fileHelp && (
          <div role="tooltip" style={{ ...styles.settingHelp, left: fileHelp.x, top: fileHelp.y }}>
            <strong>{fileHelp.help.title}</strong>
            <div style={{ marginTop: "0.35rem" }}><em>App:</em> {fileHelp.help.app}</div>
            {fileHelp.help.about && <div style={{ marginTop: "0.35rem" }}><em>About the app:</em> {fileHelp.help.about}</div>}
            <div style={{ marginTop: "0.35rem" }}><em>What it is:</em> {fileHelp.help.what}</div>
            <div style={{ marginTop: "0.35rem" }}><em>Changing it:</em> {fileHelp.help.impact}</div>
            <small style={{ color: "#7f8c8d" }}>{fileHelp.help.note}</small>
          </div>
        )}
        {scanResult && (
          <>
            <p role="status">
              {scanResult.cancelled ? "Scan cancelled; results are incomplete." : scanResult.limited ? "Scan reached its safety limit; results are incomplete." : warningCount ? "Scan finished with incomplete results." : "Scan finished."}
              {" "}{scanResult.files.length} candidates found in {scanResult.visited} entries.
            </p>
            {warningCount > 0 && (
              <p style={styles.scanNotice}>
                Skipped or inaccessible entries: {scanResult.warnings.inaccessible}; links outside scan boundaries: {scanResult.warnings.outsideBoundary};
                non-UTF-8 paths: {scanResult.warnings.nonUtf8Paths}; invalid XDG paths: {scanResult.warnings.invalidXdgPaths}.
              </p>
            )}
            {hasUnsavedChanges && <p style={styles.unsavedWarning}>Save or discard changes before opening a different file.</p>}
            {scanResult.files.length === 0 ? (
              <p>No configuration candidates found. You can still enter a path manually.</p>
            ) : (
              <>
              <div className="scan-toolbar" style={styles.scanToolbar}>
                <input type="search" aria-label="Search scan results" placeholder="Search files, apps, paths..."
                  value={scanQuery} onChange={(e) => setScanQuery(e.target.value)} style={styles.scanSearch} />
                <button onClick={() => setCollapsedApps(new Set([...providers].flatMap(([p, apps]) => apps.size === 1 ? [`a:${[...apps.keys()][0]}`] : [`p:${p}`])))} style={styles.button}>Collapse all</button>
                <button onClick={() => setCollapsedApps(new Set())} style={styles.button}>Expand all</button>
              </div>
              <label style={styles.scanNotice}>
                <input type="checkbox" checked={readyOnly} onChange={(e) => setReadyOnly(e.target.checked)} />
                {" "}Only fully supported formats (ready-to-use editors)
              </label>
              {(query || readyOnly) && <p style={styles.scanNotice}>{matchingFiles.length} of {scanResult.files.length} candidates shown.</p>}
              {matchingFiles.length === 0 && (
                <p>
                  No candidates match {readyOnly ? "the current filters" : "your search"}.{" "}
                  <button onClick={() => { setScanQuery(""); setReadyOnly(false); }} style={styles.button}>Clear filters</button>
                </p>
              )}
              <div style={styles.resultList}>
                {[...providers].map(([provider, apps]) => {
                  if (apps.size === 1) return <div key={`p:${provider}`} style={styles.resultGroup}>{renderApp(...[...apps][0])}</div>;
                  const key = `p:${provider}`;
                  const collapsed = collapsedApps.has(key);
                  const total = [...apps.values()].reduce((sum, files) => sum + files.length, 0);
                  return (
                    <div key={key} style={styles.resultGroup}>
                      <h3 style={styles.resultTitle}>
                        <button aria-expanded={!collapsed} onClick={() => toggleGroup(key)} style={styles.groupToggle}>
                          {collapsed ? "▸" : "▾"} {provider} ({apps.size} apps, {total} files)
                        </button>
                      </h3>
                      {!collapsed && <div style={styles.providerBody}>{[...apps].map(([app, files]) => renderApp(app, files))}</div>}
                    </div>
                  );
                })}
              </div>
              </>
            )}
          </>
        )}
      </section>
      </div>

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

      <div role="tabpanel" id="panel-editor" aria-labelledby="tab-editor" hidden={activeTab !== "editor"}>
      <section style={styles.section}>
        <div style={styles.formHeader}>
          <div>
            <h2 style={styles.sectionTitle}>Configuration editor</h2>
          </div>
          {loadedPath && <span className={hasUnsavedChanges ? "editor-status is-dirty" : "editor-status"}>{hasUnsavedChanges ? "Unsaved changes" : "Ready to edit"}</span>}
        </div>
        {loadedPath && <p style={styles.loadedPath}>Loaded: {loadedPath}</p>}
        {targetPath && loadedPath !== targetPath && <p style={styles.loadedPath}>Resolved target: {targetPath}</p>}
        {!loadedPath ? (
          <div style={styles.emptyState}>
            <p>No configuration loaded yet.</p>
          </div>
        ) : (
          <>
            <GuidedPanel key={`${loadedPath}:${configRevision}`} path={loadedPath} content={content} disabled={isLoading || mixedNewlines || configBusy || !configReady} config={appConfig}
              onChange={(updated) => { setContent(updated); setReviewing(false); setError(null); }}
              onError={setError} onBusyChange={setIsLoading} />
            <h3 className="source-heading">Write your own configuration</h3>
            <p style={styles.scanNotice}>Shell and system settings can affect your machine. Syntax checks do not verify application behavior or guarantee safety.</p>
            {syntax ? <label><input type="checkbox" checked={validate} disabled={isLoading}
              onChange={(e) => { setValidate(e.target.checked); setReviewing(false); }} /> Validate {syntax} syntax before saving</label>
              : <p style={styles.scanNotice}>No syntax validation is available for this file; advanced editing is unvalidated.</p>}
            {mixedNewlines && <p role="alert">This file has mixed or unsupported line endings and is read-only to avoid altering them.</p>}
            <label htmlFor="source">File contents</label>
            <textarea id="source" value={content.replace(/\r\n/g, "\n")}
              onChange={(e) => { setContent(e.target.value.replace(/\n/g, newlineStyle)); setReviewing(false); }}
              readOnly={mixedNewlines} disabled={isLoading} wrap="off" aria-describedby={hoverHelp ? "setting-help" : undefined}
              onMouseMove={handleSourceHover} onMouseLeave={hideHelp} onScroll={hideHelp} onKeyDown={hideHelp}
              style={{ ...styles.kvInput, minHeight: "24rem", resize: "vertical", display: "block", marginTop: "0.5rem", lineHeight: `${SOURCE_LINE_HEIGHT}px`, padding: `${SOURCE_PADDING}px` }} />
            {hoverHelp && (
              <div id="setting-help" role="tooltip" style={{ ...styles.settingHelp, left: hoverHelp.x, top: hoverHelp.y }}>
                <strong>{hoverHelp.help.key}</strong>
                {hoverHelp.help.value && <div>Current value: <code>{hoverHelp.help.value}</code></div>}
                {hoverHelp.help.what ? <div style={{ marginTop: "0.35rem" }}><em>What it does:</em> {hoverHelp.help.what}</div> : <div style={{ marginTop: "0.35rem" }}>No description available.</div>}
                {hoverHelp.help.effect && <div style={{ marginTop: "0.35rem" }}><em>Changing it:</em> {hoverHelp.help.effect}</div>}
                {hoverHelp.help.source && <small style={{ color: "#7f8c8d" }}>Source: {hoverHelp.help.source}</small>}
              </div>
            )}
          </>
        )}
      </section>

      {loadedPath && (
        <>
        {backups.length > 0 && <section style={styles.section}>
          <h2 style={styles.sectionTitle}>Backups from this session</h2>
          <p>Restore stages the backup for review; it does not immediately write the file. Backups from earlier sessions remain on disk and can be opened manually.</p>
          <ul>{backups.map((path) => <li key={path} style={{ overflowWrap: "anywhere", marginBottom: "0.75rem" }}>
            {path}{" "}<button disabled={isLoading} onClick={() => handleBackup(path, "restore")}>Restore</button>{" "}
            <button disabled={isLoading} onClick={() => handleBackup(path, "delete")}>Remove</button>
          </li>)}</ul>
        </section>}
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
        </>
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
      {importTarget && <ConfigImportDialog filename={importTarget.filename} onClose={() => setImportTarget(null)}
        onApplied={(view) => {
          setAppConfig(view.config);
          setConfigPath(view.path);
          setConfigRevision((revision) => revision + 1);
          setConfigReady(true);
          setConfigError(null);
          setScanNeedsRefresh(true);
          setSuccessMessage("Configuration additions applied. Scan again to refresh file support.");
          hideHelp();
          hideFileHelp();
          focusScanAfterImport.current = activeTab === "scanner";
          setImportTarget(null);
        }} />}
    </main>
  );
}

const styles = {
  container: {
    display: "flex",
    flexDirection: "column" as const,
    gap: "0",
    paddingBottom: "4rem",
  },
  header: {
    borderBottom: "1px solid #444",
    paddingBottom: "2rem",
  },
  logoContainer: {
    display: "flex",
    alignItems: "center",
    gap: "1rem",
  },
  title: {
    fontSize: "clamp(1.6rem, 3vw, 2.15rem)",
    fontWeight: "650",
    margin: 0,
    color: "#f0eee6",
    display: "flex",
    alignItems: "center",
    gap: "0.5rem",
  },
  section: {
    padding: "2rem 0",
    borderBottom: "1px solid #444",
  },
  inputGroup: {
    display: "flex",
    flexDirection: "column" as const,
    gap: "0.5rem",
  },
  label: {
    fontSize: "0.9rem",
    fontWeight: "600",
    color: "#d8dfd7",
  },
  inputWithButton: {
    display: "flex",
    gap: "0.75rem",
  },
  textInput: {
    flex: 1,
    background: "transparent",
    border: "1px solid #666",
    borderRadius: "6px",
    padding: "0.7rem 0.85rem",
    color: "#f0eee6",
    fontSize: "0.95rem",
    fontFamily: "monospace",
    outline: "none",
    transition: "border-color 0.2s",
    minWidth: 0,
  },
  button: {
    cursor: "pointer",
    padding: "0.6rem 1.2rem",
    borderRadius: "6px",
    border: "none",
    fontWeight: "600",
    fontSize: "0.95rem",
    transition: "background-color 0.2s, transform 0.1s",
    outline: "none",
  },
  buttonPrimary: {
    background: "#d0d0cc",
    color: "#1c1c1c",
  },
  buttonDisabled: {
    background: "#3d3d3d",
    color: "#b3b3b3",
    cursor: "not-allowed",
  },
  buttonSecondary: {
    background: "#444",
    color: "#f0f0f0",
  },
  scanHeader: {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "center",
    gap: "1rem",
    flexWrap: "wrap" as const,
  },
  scanNotice: {
    color: "#aebbb1",
    fontSize: "0.9rem",
  },
  scanError: {
    color: "#e5b7a9",
  },
  resultList: {
    maxHeight: "360px",
    overflowY: "auto" as const,
    borderTop: "1px solid #444",
    borderBottom: "1px solid #444",
  },
  resultGroup: {
    padding: "0.85rem 0",
    borderBottom: "1px solid #444",
  },
  scanToolbar: {
    display: "flex",
    gap: "0.5rem",
    flexWrap: "wrap" as const,
    margin: "0.5rem 0",
  },
  scanSearch: {
    flex: 1,
    padding: "0.4rem 0.6rem",
  },
  providerBody: {
    paddingLeft: "1rem",
  },
  groupToggle: {
    background: "none",
    border: "none",
    color: "inherit",
    font: "inherit",
    cursor: "pointer",
    padding: 0,
  },
  resultTitle: {
    margin: "0 0 0.4rem",
    fontSize: "1rem",
    color: "#e6e9e1",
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
    color: "#e6e9e1",
    background: "transparent",
    border: 0,
    cursor: "pointer",
    overflowWrap: "anywhere" as const,
  },
  resultPath: {
    color: "#aebbb1",
    fontFamily: "monospace",
    fontSize: "0.85rem",
  },
  settingHelp: {
    position: "fixed" as const,
    zIndex: 10,
    maxWidth: "26rem",
    padding: "0.6rem 0.8rem",
    background: "#262626",
    color: "#eff2eb",
    border: "1px solid #666",
    borderRadius: "6px",
    fontSize: "0.85rem",
    pointerEvents: "none" as const,
  },
  loadedPath: {
    color: "#aebbb1",
    fontSize: "0.85rem",
    overflowWrap: "anywhere" as const,
  },
  errorAlert: {
    borderLeft: "4px solid #c78874",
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
    borderLeft: "4px solid #91b897",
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
    gap: "1rem",
    flexWrap: "wrap" as const,
  },
  sectionTitle: {
    fontSize: "1.25rem",
    fontWeight: "650",
    margin: 0,
    color: "#f0eee6",
  },
  emptyState: {
    display: "flex",
    flexDirection: "column" as const,
    alignItems: "center",
    justifyContent: "center",
    padding: "3rem 1rem",
    color: "#aebbb1",
    textAlign: "center" as const,
    gap: "0.25rem",
  },
  formContainer: {
    display: "flex",
    flexDirection: "column" as const,
    gap: "0.4rem",
    background: "transparent",
    padding: "1rem",
    borderRadius: "6px",
    maxHeight: "450px",
    overflowY: "auto" as const,
    border: "1px solid #555",
  },
  kvInput: {
    width: "100%",
    boxSizing: "border-box" as const,
    background: "transparent",
    border: "1px solid #666",
    borderRadius: "6px",
    padding: "0.4rem 0.6rem",
    color: "#e9eee7",
    fontFamily: "monospace",
    fontSize: "0.9rem",
    outline: "none",
    transition: "border-color 0.2s",
  },
  footer: {
    display: "flex",
    justifyContent: "flex-end",
    alignItems: "center",
    gap: "1rem",
    flexWrap: "wrap" as const,
    padding: "1.25rem 0",
    borderBottom: "1px solid #444",
  },
  unsavedWarning: {
    color: "#d8b27f",
    fontSize: "0.9rem",
    fontWeight: "600",
  },
  buttonSave: {
    background: "#d0d0cc",
    color: "#1c1c1c",
  },
};
