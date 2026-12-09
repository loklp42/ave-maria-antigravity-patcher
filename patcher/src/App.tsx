import { useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { ProfilesBundlesTab } from "./components/ProfilesBundlesTab";
import { STRINGS, type BackdropMode, type UiLang } from "./i18n";
import type {
  DiagnosticsResult,
  LogLine,
  ModuleOptions,
  PatcherStatus,
  PatcherUiSettings,
  ProgressEvent,
  ThemeHint,
  UpdateCheckResult,
} from "./types";

type ModuleKey = keyof Pick<
  ModuleOptions,
  "wallpaper" | "media" | "context" | "i18n" | "accounts"
>;

const MODULE_KEYS: ModuleKey[] = [
  "wallpaper",
  "media",
  "context",
  "i18n",
  "accounts",
];

function ModuleIcon({ id }: { id: ModuleKey }) {
  switch (id) {
    case "wallpaper":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <rect x="2" y="2.5" width="12" height="11" rx="2" stroke="currentColor" strokeWidth="1.35" />
          <circle cx="5.7" cy="6" r="1.15" fill="currentColor" />
          <path d="M3.2 11.5L6.5 8.2L9.2 10.6L11 8.8L13.2 11.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      );
    case "media":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <path d="M6.5 11.5V4.2L13 3V10.2" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="4.8" cy="11.8" r="1.7" stroke="currentColor" strokeWidth="1.35" />
          <circle cx="11.3" cy="10.5" r="1.7" stroke="currentColor" strokeWidth="1.35" />
        </svg>
      );
    case "context":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.35" strokeOpacity="0.35" />
          <path d="M8 2.5A5.5 5.5 0 1 1 3.1 10.5" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" />
        </svg>
      );
    case "i18n":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <circle cx="8" cy="8" r="5.6" stroke="currentColor" strokeWidth="1.35" />
          <ellipse cx="8" cy="8" rx="2.5" ry="5.6" stroke="currentColor" strokeWidth="1.25" />
          <path d="M2.6 8H13.4" stroke="currentColor" strokeWidth="1.25" />
        </svg>
      );
    case "accounts":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
          <circle cx="6.2" cy="5.5" r="2.2" stroke="currentColor" strokeWidth="1.35" />
          <path d="M2.5 12.8C2.8 10.6 4.3 9.5 6.2 9.5C8.1 9.5 9.6 10.6 9.9 12.8" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
          <circle cx="11.3" cy="6.2" r="1.6" stroke="currentColor" strokeWidth="1.25" />
          <path d="M10.4 9.7C11.9 9.8 13.1 10.8 13.5 12.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
        </svg>
      );
  }
}

function nowTime(lang: UiLang): string {
  return new Date().toLocaleTimeString(lang === "en" ? "en-US" : "ru-RU", { hour12: false });
}

function sanitizeReadableAccentRgb(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = /^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*$/.exec(raw);
  if (!m) return null;
  let r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
  if (r > 255 || g > 255 || b > 255) return null;
  const maxC = Math.max(r, g, b);
  if (maxC < 18) return null;
  if (maxC < 165) {
    const scale = 180 / maxC;
    r = Math.min(255, r * scale);
    g = Math.min(255, g * scale);
    b = Math.min(255, b * scale);
  }
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  if (luma < 128) {
    const lift = Math.min(0.85, Math.max(0, (128 - luma) / Math.max(1, 255 - luma)));
    r += (255 - r) * lift;
    g += (255 - g) * lift;
    b += (255 - b) * lift;
  }
  return `${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}`;
}

export default function App() {
  const [appVersion, setAppVersion] = useState("2.2.0");
  const [lang, setLang] = useState<UiLang>(() => {
    const saved = localStorage.getItem("patcher_lang");
    return saved === "en" ? "en" : "ru";
  });
  const [scale, setScale] = useState<number>(() => {
    const saved = Number(localStorage.getItem("patcher_scale"));
    return saved === 90 || saved === 100 || saved === 110 ? saved : 100;
  });
  const [backdropMode, setBackdropMode] = useState<BackdropMode>(() => {
    const saved = localStorage.getItem("patcher_backdrop");
    return saved === "gradient" || saved === "solid" ? saved : "wallpaper";
  });
  const [devMode, setDevMode] = useState(false);
  const [uiHydrated, setUiHydrated] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<"patcher" | "bundles">("patcher");
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);

  const t = STRINGS[lang];

  const [status, setStatus] = useState<PatcherStatus>({
    antigravityPath: "",
    customizationFound: true,
    version: "—",
    targetAntigravityVersion: "2.39.x",
    installedPatcherVersion: null,
    state: "not_found",
    hasBackup: false,
    asarSize: 0,
    wallpaperPath: "",
    wallpaperCount: 0,
    runningProcesses: [],
    installedAt: null,
    writePermission: true,
    canElevate: false,
    canRelaunchAdmin: false,
  });

  const [options, setOptions] = useState<ModuleOptions>({
    antigravityPath: "",
    wallpaper: true,
    wallpaperDir: "",
    media: true,
    context: true,
    i18n: true,
    accounts: true,
  });

  const [theme, setTheme] = useState<ThemeHint>({
    backdropDataUrl: null,
    accentRgb: null,
  });

  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ProgressEvent | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [diag, setDiag] = useState<DiagnosticsResult | null>(null);
  const [logs, setLogs] = useState<LogLine[]>([]);
  const [hasErrorLog, setHasErrorLog] = useState(false);
  const [copied, setCopied] = useState(false);

  const langRef = useRef<UiLang>(lang);
  const logIdRef = useRef(1);
  const logEndRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    const handleInstallUpdate = () => {
    if (!updateInfo?.hasUpdate || updatingApp || busy) return;
    if (!updateInfo.downloadUrl) {
      invoke("open_release_url", { url: updateInfo.releaseUrl }).catch(() => {});
      return;
    }
    setUpdatingApp(true);
    pushLog(`${t.installingUpdate} v${updateInfo.latestVersion ?? ""}`, "info");
    invoke("install_patcher_update", { downloadUrl: updateInfo.downloadUrl })
      .catch((e) => {
        if (mountedRef.current) {
          pushLog(String(e), "error");
          setUpdatingApp(false);
        }
      });
  };

  return () => {
      mountedRef.current = false;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    langRef.current = lang;
    localStorage.setItem("patcher_lang", lang);
    document.documentElement.lang = lang;
  }, [lang]);

  useEffect(() => {
    localStorage.setItem("patcher_scale", String(scale));
    document.documentElement.style.zoom = `${scale}%`;
    document.documentElement.style.setProperty("--ui-zoom", String(scale / 100));
  }, [scale]);

  useEffect(() => {
    localStorage.setItem("patcher_backdrop", backdropMode);
  }, [backdropMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSettingsOpen(false);
        setDrawerOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    const handleInstallUpdate = () => {
    if (!updateInfo?.hasUpdate || updatingApp || busy) return;
    if (!updateInfo.downloadUrl) {
      invoke("open_release_url", { url: updateInfo.releaseUrl }).catch(() => {});
      return;
    }
    setUpdatingApp(true);
    pushLog(`${t.installingUpdate} v${updateInfo.latestVersion ?? ""}`, "info");
    invoke("install_patcher_update", { downloadUrl: updateInfo.downloadUrl })
      .catch((e) => {
        if (mountedRef.current) {
          pushLog(String(e), "error");
          setUpdatingApp(false);
        }
      });
  };

  return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const pushLog = (text: string, level: LogLine["level"] = "info") => {
    if (level === "error") setHasErrorLog(true);
    setLogs((prev) => [
      ...prev,
      { id: logIdRef.current++, time: nowTime(langRef.current), text, level },
    ]);
  };

  const refreshStatus = async (silent = false) => {
    try {
      const st = await invoke<PatcherStatus>("get_status");
      if (!mountedRef.current) return;
      setStatus(st);
      setOptions((prev) => ({
        ...prev,
        antigravityPath: st.antigravityPath,
        wallpaperDir: prev.wallpaperDir || st.wallpaperPath,
      }));
      if (!silent) {
        if (st.state === "not_found") {
          pushLog(t.folderNotFound, "warn");
        } else {
          pushLog(
            `Antigravity ${st.version} (${st.state === "patched" ? t.patched : t.original})`,
            "info"
          );
        }
        if (!st.customizationFound) {
          pushLog("customization/ not found", "error");
        }
      }
      invoke<ThemeHint>("get_theme_hint", {
        workshopDir: st.wallpaperPath || null,
      })
        .then((hint) => {
          if (!mountedRef.current) return;
          setTheme(hint);
          const safeAccent = sanitizeReadableAccentRgb(hint.accentRgb);
          if (safeAccent) {
            document.documentElement.style.setProperty("--accent-rgb", safeAccent);
          } else {
            document.documentElement.style.removeProperty("--accent-rgb");
          }
          if (typeof hint.radiusPx === "number" && Number.isFinite(hint.radiusPx)) {
            const rad = Math.max(0, Math.min(18, Math.round(hint.radiusPx)));
            document.documentElement.style.setProperty("--switch-radius", `${rad}px`);
          } else {
            document.documentElement.style.removeProperty("--switch-radius");
          }
        })
        .catch(() => {});
    } catch (err) {
      if (mountedRef.current) pushLog(String(err), "error");
    }
  };

  useEffect(() => {
    getVersion()
      .then((ver) => {
        if (mountedRef.current && ver) setAppVersion(ver);
      })
      .catch(() => {});
    invoke<PatcherUiSettings>("load_patcher_ui_settings")
      .then(async (saved) => {
        if (!mountedRef.current || !saved) return;
        if (saved.lang === "ru" || saved.lang === "en") {
          langRef.current = saved.lang;
          setLang(saved.lang);
        }
        if (saved.scale === 90 || saved.scale === 100 || saved.scale === 110) setScale(saved.scale);
        if (saved.backdropMode === "wallpaper" || saved.backdropMode === "gradient" || saved.backdropMode === "solid") {
          setBackdropMode(saved.backdropMode);
        }
        if (typeof saved.devMode === "boolean") setDevMode(saved.devMode);
        if (saved.modules || saved.wallpaperDir) {
          setOptions((prev) => ({
            ...prev,
            wallpaperDir: saved.wallpaperDir || prev.wallpaperDir,
            wallpaper: typeof saved.modules?.wallpaper === "boolean" ? saved.modules.wallpaper : prev.wallpaper,
            media: typeof saved.modules?.media === "boolean" ? saved.modules.media : prev.media,
            context: typeof saved.modules?.context === "boolean" ? saved.modules.context : prev.context,
            i18n: typeof saved.modules?.i18n === "boolean" ? saved.modules.i18n : prev.i18n,
            accounts: typeof saved.modules?.accounts === "boolean" ? saved.modules.accounts : prev.accounts,
          }));
        }
        if (typeof saved.antigravityPath === "string" && saved.antigravityPath.trim()) {
          try {
            const st = await invoke<PatcherStatus>("set_antigravity_dir", { dir: saved.antigravityPath.trim() });
            if (mountedRef.current && st.state !== "not_found") {
              await refreshStatus();
              return;
            }
          } catch {}
        }
        if (mountedRef.current) await refreshStatus();
      })
      .catch(async () => {
        if (mountedRef.current) await refreshStatus();
      })
      .finally(() => {
        if (mountedRef.current) setUiHydrated(true);
      });

    const unlistenPromise = listen<ProgressEvent>("patch-progress", (event) => {
      if (!mountedRef.current) return;
      const payload = event.payload;
      setProgress(payload);
      pushLog(payload.stage, payload.level);
    });

    const updateTimer = window.setTimeout(() => {
      invoke<UpdateCheckResult>("check_for_updates")
        .then((res) => {
          if (mountedRef.current && res) setUpdateInfo(res);
        })
        .catch(() => {});
    }, 1200);

    const handleInstallUpdate = () => {
    if (!updateInfo?.hasUpdate || updatingApp || busy) return;
    if (!updateInfo.downloadUrl) {
      invoke("open_release_url", { url: updateInfo.releaseUrl }).catch(() => {});
      return;
    }
    setUpdatingApp(true);
    pushLog(`${t.installingUpdate} v${updateInfo.latestVersion ?? ""}`, "info");
    invoke("install_patcher_update", { downloadUrl: updateInfo.downloadUrl })
      .catch((e) => {
        if (mountedRef.current) {
          pushLog(String(e), "error");
          setUpdatingApp(false);
        }
      });
  };

  return () => {
      window.clearTimeout(updateTimer);
      unlistenPromise.then((fn) => fn());
    };
  }, []);

  useEffect(() => {
    if (!uiHydrated) return;
    const timer = window.setTimeout(() => {
      invoke("save_patcher_ui_settings", {
        settings: {
          lang,
          scale,
          backdropMode,
          devMode,
          antigravityPath: options.antigravityPath || undefined,
          wallpaperDir: options.wallpaperDir || undefined,
          modules: {
            wallpaper: options.wallpaper,
            media: options.media,
            context: options.context,
            i18n: options.i18n,
            accounts: options.accounts,
          },
        },
      }).catch(() => {});
    }, 180);
    const handleInstallUpdate = () => {
    if (!updateInfo?.hasUpdate || updatingApp || busy) return;
    if (!updateInfo.downloadUrl) {
      invoke("open_release_url", { url: updateInfo.releaseUrl }).catch(() => {});
      return;
    }
    setUpdatingApp(true);
    pushLog(`${t.installingUpdate} v${updateInfo.latestVersion ?? ""}`, "info");
    invoke("install_patcher_update", { downloadUrl: updateInfo.downloadUrl })
      .catch((e) => {
        if (mountedRef.current) {
          pushLog(String(e), "error");
          setUpdatingApp(false);
        }
      });
  };

  return () => window.clearTimeout(timer);
  }, [uiHydrated, lang, scale, backdropMode, devMode, options]);

  const handleExportSettings = async (kind: "settings" | "theme" = "settings") => {
    try {
      const presetsDir = await invoke<string>("get_presets_dir").catch(() => "");
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const ext = kind === "theme" ? "agy-theme.json" : "agy-settings.json";
      const fileBase = kind === "theme" ? `ave-maria-theme-${stamp}.${ext}` : `ave-maria-settings-${stamp}.${ext}`;
      const defaultPath = presetsDir
        ? `${presetsDir.replace(/[\\/]+$/, "")}/${fileBase}`
        : fileBase;
      const target = await save({
        title: t.savePresetTitle,
        defaultPath,
        filters: [{ name: kind === "theme" ? "Ave Maria Theme JSON" : "Ave Maria Settings JSON", extensions: ["json"] }],
      });
      if (typeof target === "string" && target) {
        const out = await invoke<string>("export_settings_bundle", { targetPath: target, kind });
        pushLog(`${t.exportDone} ${out}`, "success");
      }
    } catch (err) {
      pushLog(String(err), "error");
    }
  };

  const handleImportSettings = async () => {
    try {
      const presetsDir = await invoke<string>("get_presets_dir").catch(() => undefined);
      const selected = await open({
        title: t.loadPresetTitle,
        defaultPath: presetsDir || undefined,
        multiple: false,
        filters: [{ name: "Ave Maria Settings JSON", extensions: ["json"] }],
      });
      if (typeof selected === "string" && selected) {
        const resPath = await invoke<string>("import_settings_bundle", { sourcePath: selected });
        pushLog(`${t.importDone} ${resPath}`, "success");
        await refreshStatus(true);
      }
    } catch (err) {
      pushLog(String(err), "error");
      setDrawerOpen(true);
    }
  };

  const handleCollectAiReport = async () => {
    try {
      const uiLogs = logs.map((l) => `[${l.time}] [${l.level.toUpperCase()}] ${l.text}`);
      const reportPath = await invoke<string>("collect_ai_dev_report", { uiLogs });
      pushLog(`${t.reportDone} ${reportPath}`, "success");
      try { await navigator.clipboard.writeText(reportPath); } catch {}
    } catch (err) {
      pushLog(String(err), "error");
    }
  };

  useEffect(() => {
    if (drawerOpen) {
      logEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [logs, drawerOpen]);

  const handleBrowseAntigravity = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: status.antigravityPath || undefined,
        title: t.pickAntigravityTitle,
      });
      if (typeof selected === "string" && selected) {
        const st = await invoke<PatcherStatus>("set_antigravity_dir", { dir: selected });
        setStatus(st);
        setDiag(null);
        setOptions((prev) => ({ ...prev, antigravityPath: st.antigravityPath }));
        pushLog(`Antigravity: ${selected}`);
      }
    } catch (err) {
      pushLog(String(err), "error");
    }
  };

  const handleBrowseWallpaper = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        defaultPath: options.wallpaperDir || undefined,
        title: t.pickWallpaperTitle,
      });
      if (typeof selected === "string" && selected) {
        const count = await invoke<number>("count_wallpapers", { dir: selected });
        setOptions((prev) => ({ ...prev, wallpaperDir: selected }));
        setStatus((prev) => ({ ...prev, wallpaperPath: selected, wallpaperCount: count }));
        pushLog(`${t.wallpaperFolder} ${selected} (${count})`);
      }
    } catch (err) {
      pushLog(String(err), "error");
    }
  };

  const handleApply = async () => {
    if (busy) return;
    setBusy(true);
    setProgress({ stage: t.preparing, percent: 5, level: "info" });
    try {
      await invoke("apply_patch", { options });
      await refreshStatus(true);
    } catch (err) {
      const msg = String(err);
      setProgress({ stage: msg, percent: 100, level: "error" });
      pushLog(msg, "error");
      setDrawerOpen(true);
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = async () => {
    if (busy || (!status.hasBackup && status.state !== "patched")) return;
    setBusy(true);
    setProgress({ stage: t.restoring, percent: 10, level: "info" });
    try {
      await invoke("restore_original");
      await refreshStatus(true);
    } catch (err) {
      const msg = String(err);
      setProgress({ stage: msg, percent: 100, level: "error" });
      pushLog(msg, "error");
      setDrawerOpen(true);
    } finally {
      setBusy(false);
    }
  };

  const handleLaunch = async () => {
    try {
      await invoke("launch_antigravity");
      pushLog(t.launched, "success");
    } catch (err) {
      pushLog(String(err), "error");
      setDrawerOpen(true);
    }
  };

  const handleRunDiagnostics = async () => {
    pushLog(t.diagStart);
    try {
      const res = await invoke<DiagnosticsResult>("run_diagnostics");
      setDiag(res);
      if (res.dryRunPassed && (res.writePermission || res.canElevate)) {
        pushLog(t.diagOk, "success");
      } else {
        for (const e of res.errors) {
          pushLog(e, "error");
        }
      }
    } catch (err) {
      pushLog(String(err), "error");
    }
  };

  const handleRelaunchAsAdmin = async () => {
    if (busy) return;
    try {
      await invoke("relaunch_as_admin");
    } catch (err) {
      pushLog(String(err), "error");
      setDrawerOpen(true);
    }
  };

  const handleCopyLogs = async () => {
    try {
      const text = logs
        .map((l) => `[${l.time}] [${l.level.toUpperCase()}] ${l.text}`)
        .join("\n");
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (mountedRef.current) setCopied(false);
      }, 1500);
    } catch (err) {
      pushLog(String(err), "error");
    }
  };

  const enabledCount = MODULE_KEYS.filter((k) => options[k]).length;
  const appWindow = getCurrentWindow();

  const statusLabel =
    status.state === "patched"
      ? t.patched
      : status.state === "original"
      ? t.original
      : status.state === "corrupted"
      ? t.corrupted
      : t.notFound;

  const handleInstallUpdate = () => {
    if (!updateInfo?.hasUpdate || updatingApp || busy) return;
    if (!updateInfo.downloadUrl) {
      invoke("open_release_url", { url: updateInfo.releaseUrl }).catch(() => {});
      return;
    }
    setUpdatingApp(true);
    pushLog(`${t.installingUpdate} v${updateInfo.latestVersion ?? ""}`, "info");
    invoke("install_patcher_update", { downloadUrl: updateInfo.downloadUrl })
      .catch((e) => {
        if (mountedRef.current) {
          pushLog(String(e), "error");
          setUpdatingApp(false);
        }
      });
  };

  return (
    <div className="app" onClick={() => settingsOpen && setSettingsOpen(false)}>
      {/* Ambient Backdrop */}
      <div className={`backdrop-layer ${backdropMode}`} aria-hidden="true">
        {backdropMode === "wallpaper" && theme.backdropDataUrl && (
          <img className="backdrop-img" src={theme.backdropDataUrl} alt="" />
        )}
        {backdropMode !== "solid" && <div className="backdrop-scrim" />}
      </div>

      <div className="chrome">
        {/* Titlebar */}
        <header className="titlebar" data-tauri-drag-region>
          <div className="titlebar-brand">
            <svg className="brand-mark" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <rect x="1.75" y="1.75" width="12.5" height="12.5" rx="3" stroke="currentColor" strokeWidth="1.35" />
              <path d="M5.4 10.6L8 5.1L10.6 10.6" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" strokeLinejoin="round" />
              <path d="M6.4 8.9H9.6" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
            </svg>
            <span className="brand-name">Ave Maria Patcher</span>
            <span className="brand-ver">v{appVersion}</span>
            {updateInfo?.hasUpdate && updateInfo.latestVersion && (
              <button
                type="button"
                className="update-pill"
                disabled={updatingApp || busy}
                title={updateInfo.downloadUrl ? t.installUpdateBtn : t.openReleaseBtn}
                onClick={handleInstallUpdate}
              >
                {updatingApp ? t.installingUpdate : `↑ v${updateInfo.latestVersion}`}
              </button>
            )}
          </div>

          <div className="win-controls">
            <button
              type="button"
              className={`win-btn ${settingsOpen ? "active" : ""}`}
              aria-label={t.settingsTitle}
              aria-expanded={settingsOpen}
              title={t.settingsTitle}
              onClick={(e) => {
                e.stopPropagation();
                setSettingsOpen((v) => !v);
              }}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
            </button>
            <button
              type="button"
              className="win-btn"
              aria-label={t.minimize}
              onClick={() => appWindow.minimize()}
            >
              <svg width="11" height="11" viewBox="0 0 10 10" fill="none">
                <path d="M1.5 5H8.5" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
              </svg>
            </button>
            <button
              type="button"
              className="win-btn close"
              aria-label={t.close}
              disabled={busy}
              onClick={() => {
                if (!busy) void appWindow.close();
              }}
            >
              <svg width="11" height="11" viewBox="0 0 10 10" fill="none">
                <path d="M2 2L8 8M8 2L2 8" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </header>

        <nav className="nav-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "patcher"}
            className={`nav-tab ${activeTab === "patcher" ? "active" : ""}`}
            onClick={() => setActiveTab("patcher")}
          >
            {t.tabPatcher}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "bundles"}
            className={`nav-tab ${activeTab === "bundles" ? "active" : ""}`}
            onClick={() => setActiveTab("bundles")}
          >
            {t.tabProfilesBundles}
          </button>
        </nav>

        {activeTab === "bundles" ? (
          <ProfilesBundlesTab
            lang={lang}
            busy={busy}
            setBusy={setBusy}
            pushLog={pushLog}
            onAfterImportRefresh={() => refreshStatus(true)}
          />
        ) : (
        <>
        {/* Main */}
        <main className="content">
          {/* Target Card */}
          <section className="glass-card target-card">
            <div className="target-top">
              <div className="target-title-wrap">
                <span className="target-title">
                  Antigravity {status.version !== "—" ? status.version : ""}
                </span>
                <span className={`status-pill ${status.state}`}>
                  {statusLabel}
                </span>
                {status.state === "patched" &&
                  status.installedPatcherVersion &&
                  status.installedPatcherVersion !== appVersion && (
                  <span className="target-compat-pill">
                    {t.installedPatchPrefix}{status.installedPatcherVersion}
                  </span>
                )}
              </div>

              <button
                type="button"
                className="btn btn-sm"
                onClick={handleBrowseAntigravity}
                disabled={busy}
              >
                {t.browse}
              </button>
            </div>

            <div className="path-bar" title={status.antigravityPath}>
              <span className="path-text">
                {status.antigravityPath || t.folderNotFound}
              </span>
            </div>

            {status.state !== "not_found" && status.canRelaunchAdmin && (
              <div className="target-uac-row">
                <button
                  type="button"
                  className="btn btn-sm btn-uac"
                  onClick={handleRelaunchAsAdmin}
                  disabled={busy}
                >
                  {t.relaunchAdmin}
                </button>
              </div>
            )}
          </section>

          {/* Components */}
          <div className="section-bar">
            <span className="section-label">{t.components}</span>
            <span className="section-label">
              {enabledCount} / {MODULE_KEYS.length}
            </span>
          </div>

          <section className="glass-card modules-card">
            {MODULE_KEYS.map((key) => {
              const checked = options[key];
              const meta = t.modules[key];
              const handleInstallUpdate = () => {
    if (!updateInfo?.hasUpdate || updatingApp || busy) return;
    if (!updateInfo.downloadUrl) {
      invoke("open_release_url", { url: updateInfo.releaseUrl }).catch(() => {});
      return;
    }
    setUpdatingApp(true);
    pushLog(`${t.installingUpdate} v${updateInfo.latestVersion ?? ""}`, "info");
    invoke("install_patcher_update", { downloadUrl: updateInfo.downloadUrl })
      .catch((e) => {
        if (mountedRef.current) {
          pushLog(String(e), "error");
          setUpdatingApp(false);
        }
      });
  };

  return (
                <div key={key} className="module-item">
                  <label className={`module-row ${checked ? "active" : ""}`} title={meta.desc}>
                    <div className="module-left">
                      <span className="module-icon">
                        <ModuleIcon id={key} />
                      </span>
                      <span className="module-title">{meta.title}</span>
                    </div>
                    <input
                      type="checkbox"
                      role="switch"
                      aria-checked={checked}
                      className="switch"
                      checked={checked}
                      disabled={busy}
                      onChange={(e) =>
                        setOptions((prev) => ({
                          ...prev,
                          [key]: e.target.checked,
                        }))
                      }
                    />
                  </label>

                  {key === "wallpaper" && checked && (
                    <div className="workshop-strip">
                      <span className="workshop-tag">{t.wallpaperFolder}</span>
                      <span className="workshop-path" title={options.wallpaperDir}>
                        {options.wallpaperDir || t.wallpaperNotFound}
                      </span>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => invoke("open_custom_wallpapers").catch((e) => pushLog(String(e), "error"))}
                        disabled={busy}
                      >
                        {t.customPhotos}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={handleBrowseWallpaper}
                        disabled={busy}
                      >
                        {t.folder}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </section>

          {/* Progress */}
          {progress && (
            <div className={`glass-card progress-card ${progress.level}`}>
              <div className="progress-head">
                <span className="progress-text" title={progress.stage}>{progress.stage}</span>
                <span className="progress-pct">{progress.percent}%</span>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{ width: `${Math.min(100, Math.max(0, progress.percent))}%` }}
                />
              </div>
            </div>
          )}
        </main>

        {/* Action Bar */}
        <footer className="footer">
          <div className="footer-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={handleApply}
              disabled={busy || status.state === "not_found" || !status.customizationFound}
            >
              {busy
                ? t.working
                : status.state === "patched"
                ? t.update
                : t.install}
            </button>

            <button
              type="button"
              className="btn"
              onClick={handleRestore}
              disabled={busy || (!status.hasBackup && status.state !== "patched")}
              title={t.restoreTitle}
            >
              {t.restore}
            </button>

            <button
              type="button"
              className="btn"
              onClick={handleLaunch}
              disabled={busy || status.state === "not_found"}
            >
              {t.launch}
            </button>
          </div>

          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => {
              setDrawerOpen((v) => !v);
              setHasErrorLog(false);
            }}
          >
            {hasErrorLog && <span className="log-dot" />}
            {t.log}
          </button>
        </footer>
        </>
        )}
      </div>

      {/* Patcher Settings Popover */}
      {settingsOpen && (
        <div className="settings-popover" onClick={(e) => e.stopPropagation()}>
          <div className="settings-head">
            <span>{t.settingsTitle}</span>
          </div>

          <div className="settings-group">
            <span className="settings-label">{t.language}</span>
            <div className="seg-row">
              <button
                type="button"
                className={`seg-btn ${lang === "ru" ? "active" : ""}`}
                onClick={() => setLang("ru")}
              >
                Русский
              </button>
              <button
                type="button"
                className={`seg-btn ${lang === "en" ? "active" : ""}`}
                onClick={() => setLang("en")}
              >
                English
              </button>
            </div>
          </div>

          <div className="settings-group">
            <span className="settings-label">{t.scale}</span>
            <div className="seg-row">
              {[90, 100, 110].map((v) => (
                <button
                  key={v}
                  type="button"
                  className={`seg-btn ${scale === v ? "active" : ""}`}
                  onClick={() => setScale(v)}
                >
                  {v}%
                </button>
              ))}
            </div>
          </div>

          <div className="settings-group">
            <span className="settings-label">{t.backdrop}</span>
            <div className="seg-row">
              <button
                type="button"
                className={`seg-btn ${backdropMode === "wallpaper" ? "active" : ""}`}
                onClick={() => setBackdropMode("wallpaper")}
              >
                {t.backdropWallpaper}
              </button>
              <button
                type="button"
                className={`seg-btn ${backdropMode === "gradient" ? "active" : ""}`}
                onClick={() => setBackdropMode("gradient")}
              >
                {t.backdropGradient}
              </button>
              <button
                type="button"
                className={`seg-btn ${backdropMode === "solid" ? "active" : ""}`}
                onClick={() => setBackdropMode("solid")}
              >
                {t.backdropSolid}
              </button>
            </div>
          </div>

          <div className="settings-group">
            <span className="settings-label">{t.configSection}</span>
            <div className="settings-btn-row">
              <button type="button" className="btn btn-sm" onClick={() => handleExportSettings("theme")} disabled={busy}>
                {t.exportTheme}
              </button>
              <button type="button" className="btn btn-sm" onClick={() => handleExportSettings("settings")} disabled={busy}>
                {t.exportSettings}
              </button>
              <button type="button" className="btn btn-sm" onClick={handleImportSettings} disabled={busy}>
                {t.importSettings}
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => invoke("open_user_config_dir").catch((e) => pushLog(String(e), "error"))}
                disabled={busy}
              >
                {t.openConfigDir}
              </button>
            </div>
          </div>

          <div className="settings-group">
            <span className="settings-label">
              {t.updatesLabel} · v{appVersion} ({t.targetAgPrefix} {status.targetAntigravityVersion})
            </span>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                {checkingUpdate
                  ? t.checkingUpdates
                  : updateInfo?.hasUpdate && updateInfo.latestVersion
                  ? `${t.updateAvailableBadge}: v${updateInfo.latestVersion}`
                  : updateInfo?.status === "up_to_date"
                  ? t.upToDateText
                  : t.offlineText}
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                {updateInfo?.hasUpdate && (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    disabled={updatingApp || busy}
                    onClick={handleInstallUpdate}
                  >
                    {updatingApp
                      ? t.installingUpdate
                      : updateInfo.downloadUrl
                      ? t.installUpdateBtn
                      : t.openReleaseBtn}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={checkingUpdate || updatingApp}
                  onClick={() => {
                    setCheckingUpdate(true);
                    invoke<UpdateCheckResult>("check_for_updates")
                      .then((res) => { if (mountedRef.current && res) setUpdateInfo(res); })
                      .catch(() => {})
                      .finally(() => { if (mountedRef.current) setCheckingUpdate(false); });
                  }}
                >
                  {t.checkUpdatesBtn}
                </button>
              </div>
            </div>
          </div>

          <div className="settings-group">
            <label className="settings-switch-row">
              <div className="settings-switch-meta">
                <span className="settings-switch-title">{t.devModeLabel}</span>
                <span className="settings-switch-desc">{t.devModeDesc}</span>
              </div>
              <input
                type="checkbox"
                role="switch"
                aria-checked={devMode}
                className="switch"
                checked={devMode}
                disabled={busy}
                onChange={(e) => setDevMode(e.target.checked)}
              />
            </label>
            {devMode && (
              <div className="settings-dev-btns">
                <button type="button" className="btn btn-sm" onClick={handleCollectAiReport} disabled={busy}>
                  {t.collectAiReport}
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => invoke("open_dev_dumps_dir").catch((e) => pushLog(String(e), "error"))}
                  disabled={busy}
                >
                  {t.openDevDumps}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Log & Verification Drawer */}
      {drawerOpen && (
        <div
          className="drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDrawerOpen(false);
          }}
        >
          <div className="drawer" role="dialog" aria-modal="true" aria-label={t.logTitle}>
            <div className="drawer-head">
              <span className="drawer-title">{t.logTitle}</span>
              <div className="drawer-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleRunDiagnostics}
                  disabled={busy}
                >
                  {t.checkFiles}
                </button>
                {devMode && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={handleCollectAiReport}
                    disabled={busy}
                  >
                    {t.collectAiReport}
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={handleCopyLogs}
                >
                  {copied ? t.copied : t.copy}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setDrawerOpen(false)}
                >
                  {t.close}
                </button>
              </div>
            </div>

            {diag && (
              <div className="diag-bar">
                <span className="diag-item">
                  {t.writeAccess}{" "}
                  <b className={diag.writePermission || diag.canElevate ? "ok" : "err"}>
                    {diag.writePermission ? t.ok : diag.canElevate ? (status.canRelaunchAdmin ? "UAC" : "pkexec") : t.noAccess}
                  </b>
                </span>
                <span className="diag-item">
                  {t.filesCheck}{" "}
                  <b className={diag.dryRunPassed ? "ok" : "err"}>
                    {diag.dryRunPassed ? t.ok : `${t.errorsCount} ${diag.errors.length}`}
                  </b>
                </span>
                <span className="diag-item">
                  {t.backup}: <b>{diag.backupExists ? t.yes : t.no}</b>
                </span>
                {!diag.writePermission && status.canRelaunchAdmin && (
                  <button
                    type="button"
                    className="btn btn-sm btn-uac"
                    onClick={handleRelaunchAsAdmin}
                    disabled={busy}
                  >
                    {t.relaunchAdmin}
                  </button>
                )}
              </div>
            )}

            <div className="log-list">
              {logs.map((line) => (
                <div key={line.id} className={`log-line ${line.level}`}>
                  <span className="log-time">{line.time}</span>
                  <span>{line.text}</span>
                </div>
              ))}
              <div ref={logEndRef} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
