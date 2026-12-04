type Props = {
  path: string;
  busy: boolean;
  onExtend: () => void;
};

export default function SettingsPanel({ path, busy, onExtend }: Props) {
  return <section className="settings-panel" aria-labelledby="settings-title">
    <h2 id="settings-title">DotTinker settings</h2>
    <p>Your existing customizations remain active in <code>{path}</code>.</p>
    <p>Definition editing has moved to a reviewed import workflow. Export your current configuration, have your own AI agent add definitions, then review and apply the additions.</p>
    <button type="button" disabled={busy} onClick={onExtend}>Export or import app configuration</button>
  </section>;
}
