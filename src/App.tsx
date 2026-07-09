import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";

type ConfigLine =
  | { type: "Comment"; text: string }
  | { type: "Empty" }
  | { type: "KeyValue"; key: string; value: string; prefix: string; suffix: string };

export default function App() {
  const [filePath, setFilePath] = useState("");
  const [lines, setLines] = useState<ConfigLine[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  const handleLoad = async () => {
    if (!filePath.trim()) {
      setError("Please enter a valid absolute file path.");
      return;
    }

    setIsLoading(true);
    setError(null);
    setSuccessMessage(null);
    setLines([]);

    try {
      const parsedLines = await invoke<ConfigLine[]>("read_config_file", {
        pathStr: filePath,
      });
      setLines(parsedLines);
      setHasUnsavedChanges(false);
    } catch (err) {
      console.error("Load Error:", err);
      setError(String(err));
    } finally {
      setIsLoading(false);
    }
  };

  const handleValueChange = (index: number, newValue: string) => {
    setLines((prevLines) => {
      const updated = [...prevLines];
      const current = updated[index];
      if (current && current.type === "KeyValue") {
        updated[index] = { ...current, value: newValue };
      }
      return updated;
    });
    setHasUnsavedChanges(true);
  };

  const handleSave = async () => {
    if (!filePath.trim()) {
      setError("Please load a file first.");
      return;
    }

    setIsLoading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      await invoke("save_config_file", {
        pathStr: filePath,
        lines: lines,
      });
      setSuccessMessage("Configuration saved successfully!");
      setHasUnsavedChanges(false);
    } catch (err) {
      console.error("Save Error:", err);
      setError(String(err));
    } finally {
      setIsLoading(false);
    }
  };

  const keyValuesCount = lines.filter((l) => l.type === "KeyValue").length;

  return (
    <div style={styles.container}>
      {/* Header */}
      <header style={styles.header}>
        <div style={styles.logoContainer}>
          <span style={styles.logoIcon}>⚙️</span>
          <h1 style={styles.title}>Dotfile Customizer <span style={styles.badge}>MVP</span></h1>
        </div>
        <p style={styles.subtitle}>
          Optimized for Linux (Fedora KDE Plasma Breeze style) config editing.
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
              onClick={handleLoad}
              style={{
                ...styles.button,
                ...(isLoading ? styles.buttonDisabled : styles.buttonPrimary),
              }}
              disabled={isLoading}
            >
              {isLoading ? "Loading..." : "Load File"}
            </button>
          </div>
          <small style={styles.hint}>
            Try system files (e.g., <code>/etc/environment</code> or <code>/etc/hosts</code>) to test permission denial handling, or local files in your home directory.
          </small>
        </div>
      </section>

      {/* Status Messages */}
      {error && (
        <div style={styles.errorAlert}>
          <div style={styles.alertHeader}>
            <strong>⚠️ Access Error Occurred</strong>
          </div>
          <div style={styles.alertBody}>{error}</div>
        </div>
      )}

      {successMessage && (
        <div style={styles.successAlert}>
          <strong>✓ Success:</strong> {successMessage}
        </div>
      )}

      {/* Dynamic Form Area */}
      <section style={styles.section}>
        <div style={styles.formHeader}>
          <h2 style={styles.sectionTitle}>Configuration Values</h2>
          {lines.length > 0 && (
            <span style={styles.statsBadge}>
              {keyValuesCount} keys found ({lines.length} total lines)
            </span>
          )}
        </div>

        {lines.length === 0 ? (
          <div style={styles.emptyState}>
            <p>No configuration loaded yet.</p>
            <p style={{ fontSize: "0.9rem", color: "#7f8c8d" }}>
              Enter an absolute path above and click <strong>Load File</strong>.
            </p>
          </div>
        ) : (
          <div style={styles.formContainer}>
            {lines.map((line, idx) => {
              if (line.type === "Comment") {
                return (
                  <div key={idx} style={styles.commentLine}>
                    {line.text}
                  </div>
                );
              }
              if (line.type === "Empty") {
                return <div key={idx} style={styles.emptyLine} />;
              }
              if (line.type === "KeyValue") {
                return (
                  <div key={idx} style={styles.kvRow}>
                    <div style={styles.kvLabelContainer}>
                      <span style={styles.kvLabel}>{line.key}</span>
                    </div>
                    <div style={styles.kvValueContainer}>
                      <input
                        type="text"
                        value={line.value}
                        onChange={(e) => handleValueChange(idx, e.target.value)}
                        style={styles.kvInput}
                      />
                    </div>
                  </div>
                );
              }
              return null;
            })}
          </div>
        )}
      </section>

      {/* Save Button Footer */}
      {lines.length > 0 && (
        <footer style={styles.footer}>
          {hasUnsavedChanges && (
            <span style={styles.unsavedWarning}>⚠️ You have unsaved changes</span>
          )}
          <button
            onClick={handleSave}
            style={{
              ...styles.button,
              ...styles.buttonSave,
              ...(isLoading ? styles.buttonDisabled : {}),
            }}
            disabled={isLoading}
          >
            {isLoading ? "Saving..." : "Save Configuration"}
          </button>
        </footer>
      )}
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
