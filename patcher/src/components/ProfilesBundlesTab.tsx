import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { UiLang } from "../i18n";
import { STRINGS } from "../i18n";
import type {
  BundleExportOptions,
  BundleImportResult,
  BundleInspectReport,
  ProfilesOverview,
} from "../types";

interface FrostedOption {
  value: string;
  label: string;
}

function FrostedSelect({
  value,
  options,
  onChange,
}: {
  value: string;
  options: FrostedOption[];
  onChange: (nextVal: string) => void;
}) {
  const [openMenu, setOpenMenu] = useState(false);
  const [flipUp, setFlipUp] = useState(false);
  const [alignRight, setAlignRight] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const activeOpt = options.find((o) => o.value === value) || options[0];

  useEffect(() => {
    if (!openMenu) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpenMenu(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenu(false);
    };
    const onResize = () => setOpenMenu(false);
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", onResize);
    };
  }, [openMenu]);

  const handleToggle = () => {
    setOpenMenu((prev) => {
      const next = !prev;
      if (next && wrapRef.current) {
        try {
          const rect = wrapRef.current.getBoundingClientRect();
          const container = wrapRef.current.closest(".bundle-modal-card, .content") as HTMLElement | null;
          const bRect = container?.getBoundingClientRect();
          const lowBound = Math.min(bRect ? bRect.bottom : window.innerHeight, window.innerHeight);
          const highBound = Math.max(bRect ? bRect.top : 0, 0);
          const spaceBelow = lowBound - rect.bottom;
          const spaceAbove = rect.top - highBound;
          setFlipUp(spaceBelow < 225 && spaceAbove > spaceBelow);
          const maxRight = Math.min(bRect ? bRect.right : window.innerWidth, window.innerWidth);
          setAlignRight(rect.left + 260 > maxRight - 8 && rect.right - 260 >= 8);
        } catch {
          setFlipUp(false);
          setAlignRight(false);
        }
      }
      return next;
    });
  };

  return (
    <div className="tauri-cselect" ref={wrapRef}>
      <button
        type="button"
        className="tauri-cselect-btn"
        aria-haspopup="listbox"
        aria-expanded={openMenu}
        onClick={handleToggle}
      >
        <span>{activeOpt?.label || ""}</span>
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </button>
      {openMenu && (
        <div className={`tauri-cselect-menu${flipUp ? " flip-up" : ""}${alignRight ? " align-right" : ""}`} role="listbox">
          {options.map((opt) => (
            <button
              key={opt.value}
              type="button"
              className={`tauri-cselect-opt${opt.value === activeOpt?.value ? " active" : ""}`}
              onClick={() => {
                onChange(opt.value);
                setOpenMenu(false);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface Props {
  lang: UiLang;
  busy: boolean;
  setBusy: (b: boolean) => void;
  pushLog: (msg: string, level?: "info" | "success" | "warn" | "error") => void;
  onAfterImportRefresh: () => void;
}

export function ProfilesBundlesTab({ lang, busy, setBusy, pushLog, onAfterImportRefresh }: Props) {
  const t = STRINGS[lang];
  const [overview, setOverview] = useState<ProfilesOverview | null>(null);
  const [exportOpts, setExportOpts] = useState<BundleExportOptions>({
    includeSkills: true,
    includeRules: true,
    includePlugins: true,
    includeHooks: true,
    includeProjects: true,
    includeMcp: true,
    includeTheme: true,
    sourceProfileId: null,
  });
  const [inspectReport, setInspectReport] = useState<BundleInspectReport | null>(null);
  const [importTarget, setImportTarget] = useState("shared");
  const [conflictStrategy, setConflictStrategy] = useState<"skip" | "overwrite" | "copy">("skip");
  const [importTheme, setImportTheme] = useState(true);
  const [preserveMcp, setPreserveMcp] = useState(true);
  const [rebinds, setRebinds] = useState<Record<string, string>>({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadOverview = async () => {
    try {
      const data = await invoke<ProfilesOverview>("get_profiles_overview");
      if (mountedRef.current) setOverview(data);
    } catch (err) {
      pushLog(String(err), "error");
    }
  };

  useEffect(() => {
    void loadOverview();
  }, []);

  useEffect(() => {
    if (!inspectReport) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        setInspectReport(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [inspectReport, busy]);

  const ideRunning = (overview?.runningProcesses?.length ?? 0) > 0;

  const handleSyncVault = async () => {
    if (busy || ideRunning) return;
    setBusy(true);
    try {
      const res = await invoke<{ syncedProfiles: string[]; skippedOverrideProfiles: string[] }>(
        "sync_shared_vault_offline",
        { targetProfileIds: [], force: false }
      );
      pushLog(
        `${t.syncVaultDone}: ${res.syncedProfiles.length} (${res.skippedOverrideProfiles.length} ${t.overrideTag})`,
        "success"
      );
      await loadOverview();
    } catch (err) {
      pushLog(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleExportBundle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const picked = await save({
        title: t.saveBundleDialogTitle,
        defaultPath: "ave-maria-profile.agy-bundle.zip",
        filters: [{ name: "Ave Maria Bundle", extensions: ["zip"] }],
      });
      if (typeof picked !== "string" || !picked) return;
      const outPath = await invoke<string>("export_agy_bundle", {
        targetPath: picked,
        options: exportOpts,
      });
      pushLog(`${t.exportBundleDone} ${outPath}`, "success");
    } catch (err) {
      pushLog(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleInspectBundle = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const picked = await open({
        title: t.openBundleDialogTitle,
        multiple: false,
        filters: [{ name: "Ave Maria Bundle", extensions: ["zip"] }],
      });
      if (typeof picked !== "string" || !picked) return;
      const rep = await invoke<BundleInspectReport>("inspect_agy_bundle", { sourcePath: picked });
      if (!mountedRef.current) return;
      setInspectReport(rep);
      setRebinds({});
      setImportTarget("shared");
    } catch (err) {
      pushLog(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const handleRebindProjectFolder = async (manifestPath: string) => {
    try {
      const picked = await open({
        directory: true,
        multiple: false,
      });
      if (typeof picked === "string" && picked) {
        setRebinds((prev) => ({ ...prev, [manifestPath]: picked }));
      }
    } catch (err) {
      pushLog(String(err), "error");
    }
  };

  const handleImportConfirm = async () => {
    if (!inspectReport || busy || ideRunning || !inspectReport.sha256Verified) return;
    setBusy(true);
    try {
      const res = await invoke<BundleImportResult>("import_agy_bundle", {
        options: {
          sourcePath: inspectReport.sourcePath,
          target: importTarget,
          conflictStrategy,
          importTheme,
          preserveExistingMcpSecrets: preserveMcp,
          projectRebinds: rebinds,
        },
      });
      pushLog(
        `${t.importBundleDone} +${res.importedFiles}, skip=${res.skippedFiles}, overwrite=${res.overwrittenFiles}, copy=${res.renamedCopies}`,
        "success"
      );
      setInspectReport(null);
      await loadOverview();
      onAfterImportRefresh();
    } catch (err) {
      pushLog(String(err), "error");
    } finally {
      setBusy(false);
    }
  };

  const exportChecks: Array<{ key: keyof BundleExportOptions; label: string }> = [
    { key: "includeSkills", label: t.exportIncludeSkills },
    { key: "includeRules", label: t.exportIncludeRules },
    { key: "includePlugins", label: t.exportIncludePlugins },
    { key: "includeHooks", label: t.exportIncludeHooks },
    { key: "includeProjects", label: t.exportIncludeProjects },
    { key: "includeMcp", label: t.exportIncludeMcp },
    { key: "includeTheme", label: t.exportIncludeTheme },
  ];

  return (
    <main className="content">
      {ideRunning && <div className="bundle-warn-banner">{t.bundlesOfflineWarning}</div>}

      {/* Offline Profiles & Shared Vault Overview */}
      <section className="glass-card bundle-card">
        <div className="bundle-row">
          <span className="target-title">{t.profilesHeader}</span>
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="btn btn-sm" onClick={loadOverview} disabled={busy}>
              {t.refreshBtn}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={handleSyncVault}
              disabled={busy || ideRunning}
            >
              {t.syncVaultBtn}
            </button>
          </div>
        </div>

        <div className="path-bar" title={overview?.sharedVaultDir || ""}>
          <span className="path-text">
            {t.sharedVaultPathLabel} {overview?.sharedVaultDir || "..."} (
            {overview
              ? lang === "ru"
                ? `навыков: ${overview.sharedCounts?.skills ?? 0} · правил: ${overview.sharedCounts?.rules ?? 0} · расширений: ${overview.sharedCounts?.plugins ?? 0} · сценариев: ${overview.sharedCounts?.hooks ?? 0}`
                : `${overview.sharedCounts?.skills ?? 0} skills · ${overview.sharedCounts?.rules ?? 0} rules · ${overview.sharedCounts?.plugins ?? 0} plugins · ${overview.sharedCounts?.hooks ?? 0} hooks`
              : "..."}
            )
          </span>
        </div>

        <div className="bundle-prof-list">
          {(overview?.profiles ?? []).map((p) => (
            <div key={p.id} className="bundle-prof-item">
              <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                <b>{p.label} <span style={{ opacity: 0.65 }}>({p.id})</span></b>
                <span style={{ opacity: 0.65 }}>
                  {((p.isolationMode === "winuser" || p.isolationMode === "win_user")
                    ? (lang === "ru" ? "Профиль Windows" : "Windows profile")
                    : p.isolationMode === "native"
                    ? (lang === "ru" ? "Общий режим" : "Shared mode")
                    : (lang === "ru" ? "Отдельный профиль" : "Isolated profile"))} · {p.projectCount} {t.projectsCountLabel}
                </span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                {p.override && <span className="tag-badge warn">{t.overrideTag}</span>}
                <span className="tag-badge">
                  {p.lastSyncAt > 0 ? new Date(p.lastSyncAt).toLocaleDateString() : t.neverSynced}
                </span>
              </div>
            </div>
          ))}
        </div>

        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
          <b>{t.presetsHeader}:</b>{" "}
          {overview && Array.isArray(overview.presets) && overview.presets.length > 0
            ? overview.presets.map((pr) => pr.name).join(", ")
            : t.noPresets}
        </div>
      </section>

      {/* Export / Inspect & Import .agy-bundle.zip */}
      <section className="glass-card bundle-card">
        <div className="bundle-row">
          <span className="target-title">{t.exportBundleHeader}</span>
          <FrostedSelect
            value={exportOpts.sourceProfileId || ""}
            options={[
              { value: "", label: t.exportOnlyShared },
              ...(overview?.profiles ?? []).map((p) => ({
                value: p.id,
                label: `${t.exportSourceProfile} ${p.label} (${p.id})`,
              })),
            ]}
            onChange={(val) =>
              setExportOpts((prev) => ({
                ...prev,
                sourceProfileId: val ? val : null,
              }))
            }
          />
        </div>

        <div className="bundle-check-grid">
          {exportChecks.map((item) => (
            <label key={item.key} className="bundle-chk">
              <input
                type="checkbox"
                checked={Boolean(exportOpts[item.key])}
                onChange={(e) =>
                  setExportOpts((prev) => ({ ...prev, [item.key]: e.target.checked }))
                }
              />
              <span>{item.label}</span>
            </label>
          ))}
        </div>

        <div className="bundle-row">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleExportBundle}
            disabled={busy}
          >
            {t.exportBundleBtn}
          </button>
          <button
            type="button"
            className="btn"
            onClick={handleInspectBundle}
            disabled={busy}
          >
            {t.inspectImportBtn}
          </button>
        </div>
      </section>

      {/* Bundle Inspection & Import Modal */}
      {inspectReport && (
        <div
          className="bundle-modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setInspectReport(null);
          }}
        >
          <div className="bundle-modal-card" role="dialog" aria-modal="true">
            <div className="bundle-row">
              <span className="target-title">{t.bundleModalTitle}</span>
              <span className={`tag-badge ${inspectReport.sha256Verified ? "ok" : "warn"}`}>
                {t.shaLabel} {inspectReport.sha256Verified ? t.shaOk : t.shaBad}
              </span>
            </div>

            <div style={{ fontSize: 12, color: "var(--text-muted)", display: "flex", gap: 14, flexWrap: "wrap" }}>
              <span>{t.filesInBundle} <b>{inspectReport.fileCount}</b></span>
              <span>{t.conflictsFound} <b>{inspectReport.conflicts.length}</b></span>
              {inspectReport.hasTheme && <span className="tag-badge ok">.agy-theme.json</span>}
            </div>

            {inspectReport.mcpSecretPlaceholders > 0 && (
              <div className="bundle-warn-banner">{t.mcpSecretsWarn}</div>
            )}
            {inspectReport.hardcodedUserPaths.length > 0 && (
              <div className="bundle-warn-banner">
                {t.userPathsWarn} ({inspectReport.hardcodedUserPaths.join(", ")})
              </div>
            )}

            {inspectReport.projectTemplates.length > 0 && (
              <div className="bundle-prof-list">
                {inspectReport.projectTemplates.map((pt) => {
                  const rebound = rebinds[pt.manifestPath];
                  return (
                    <div key={pt.manifestPath} className="bundle-prof-item">
                      <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
                        <b>{pt.name}</b>
                        <span style={{ opacity: 0.7 }}>{rebound || pt.originalPath}</span>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <span className={`tag-badge ${rebound || !pt.missingLocally ? "ok" : "warn"}`}>
                          {rebound || !pt.missingLocally ? t.projectOkTag : t.projectMissingTag}
                        </span>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleRebindProjectFolder(pt.manifestPath)}
                          disabled={busy}
                        >
                          {t.rebindFolderBtn}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="bundle-file-list">
              {inspectReport.files.map((f) => (
                <div key={f.path} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <span>[{f.category}] {f.path}</span>
                  <span style={{ opacity: 0.6 }}>{f.bytes} B</span>
                </div>
              ))}
            </div>

            <div className="bundle-row">
              <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
                <span>{t.targetLabel}</span>
                <FrostedSelect
                  value={importTarget}
                  options={[
                    { value: "shared", label: t.targetShared },
                    ...(overview?.profiles ?? []).map((p) => ({
                      value: p.id,
                      label: `${p.label} (${p.id})`,
                    })),
                  ]}
                  onChange={setImportTarget}
                />
              </label>

              <label style={{ fontSize: 12, display: "flex", alignItems: "center", gap: 6 }}>
                <span>{t.conflictLabel}</span>
                <FrostedSelect
                  value={conflictStrategy}
                  options={[
                    { value: "skip", label: t.conflictSkip },
                    { value: "overwrite", label: t.conflictOverwrite },
                    { value: "copy", label: t.conflictCopy },
                  ]}
                  onChange={(val) => setConflictStrategy(val as "skip" | "overwrite" | "copy")}
                />
              </label>
            </div>

            <div className="bundle-check-grid">
              {inspectReport.hasTheme && (
                <label className="bundle-chk">
                  <input type="checkbox" checked={importTheme} onChange={(e) => setImportTheme(e.target.checked)} />
                  <span>{t.importThemeOpt}</span>
                </label>
              )}
              <label className="bundle-chk">
                <input type="checkbox" checked={preserveMcp} onChange={(e) => setPreserveMcp(e.target.checked)} />
                <span>{t.preserveMcpOpt}</span>
              </label>
            </div>

            <div className="bundle-row" style={{ justifyContent: "flex-end" }}>
              <button type="button" className="btn btn-sm" onClick={() => setInspectReport(null)} disabled={busy}>
                {t.close}
              </button>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleImportConfirm}
                disabled={busy || ideRunning || !inspectReport.sha256Verified}
              >
                {t.importBundleBtn}
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
