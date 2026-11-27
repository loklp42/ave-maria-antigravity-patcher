import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { STRINGS, type UiLang } from "./i18n";
import type {
  AccountProxyMode,
  AccountSummary,
  AccountsOverview,
  NetworkOverview,
  NetworkTestResult,
  StartupMode,
} from "./types";

interface AccountsTabProps {
  lang: UiLang;
  overview: AccountsOverview | null;
  networkOverview: NetworkOverview | null;
  busyGlobal: boolean;
  onRefresh: () => Promise<void>;
  onOverviewChange: (next: AccountsOverview) => void;
  onOpenNetworkTab: () => void;
  onLog: (msg: string, level?: "info" | "success" | "warn" | "error") => void;
}

function getAccountTitle(acc: AccountSummary, defaultName: string): string {
  if (acc.customLabel) return acc.customLabel;
  if (acc.displayName) return acc.displayName;
  if (acc.email) return acc.email;
  return acc.id === "default" ? defaultName : acc.id;
}

function getInitials(title: string): string {
  const clean = title.trim();
  if (!clean) return "A";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

export function AccountsTab({
  lang,
  overview,
  networkOverview,
  busyGlobal,
  onRefresh,
  onOverviewChange,
  onOpenNetworkTab,
  onLog,
}: AccountsTabProps) {
  const t = STRINGS[lang].acc;
  const isWin = overview?.platform === "win32";

  const [newLabel, setNewLabel] = useState("");
  const [opBusy, setOpBusy] = useState(false);
  const [banner, setBanner] = useState<{ text: string; isError?: boolean } | null>(null);

  const [editingNameId, setEditingNameId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");

  const [editingProxyId, setEditingProxyId] = useState<string | null>(null);
  const [proxyModeDraft, setProxyModeDraft] = useState<AccountProxyMode>("inherit");
  const [proxyUrlDraft, setProxyUrlDraft] = useState("");
  const [proxyTestMsg, setProxyTestMsg] = useState<{ text: string; ok: boolean | null } | null>(null);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [confirmDefaultIso, setConfirmDefaultIso] = useState(false);

  const disabled = busyGlobal || opBusy;
  const accounts = overview?.accounts || [];

  const handleStartupMode = async (mode: StartupMode, primaryId?: string) => {
    if (disabled) return;
    setBanner(null);
    try {
      const next = await invoke<AccountsOverview>("set_startup_mode", {
        mode,
        primaryAccountId: primaryId ?? overview?.primaryAccountId ?? "default",
      });
      onOverviewChange(next);
    } catch (err) {
      setBanner({ text: String(err), isError: true });
    }
  };

  const handleAddAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (disabled) return;
    const label = newLabel.trim();
    setOpBusy(true);
    setConfirmDeleteId(null);
    setConfirmDefaultIso(false);
    setBanner({ text: isWin ? t.addingWin : t.addingUnix });
    try {
      const next = await invoke<AccountsOverview>("add_account", { label });
      onOverviewChange(next);
      setNewLabel("");
      setBanner(null);
      onLog(`Account added${label ? `: ${label}` : ""}`, "success");
    } catch (err) {
      const msg = String(err);
      setBanner({ text: msg, isError: true });
      onLog(msg, "error");
    } finally {
      setOpBusy(false);
    }
  };

  const commitRename = async (id: string) => {
    if (editingNameId !== id) return;
    setEditingNameId(null);
    try {
      const next = await invoke<AccountsOverview>("rename_account", {
        id,
        label: nameDraft.trim(),
      });
      onOverviewChange(next);
    } catch (err) {
      setBanner({ text: String(err), isError: true });
    }
  };

  const openProxyEditor = (acc: AccountSummary) => {
    setConfirmDeleteId(null);
    setConfirmDefaultIso(false);
    setEditingNameId(null);
    if (editingProxyId === acc.id) {
      setEditingProxyId(null);
      setProxyTestMsg(null);
      return;
    }
    setEditingProxyId(acc.id);
    setProxyModeDraft(acc.proxyMode || "inherit");
    setProxyUrlDraft(acc.hasProxyAuth ? "" : acc.proxyRedactedUrl || "");
    setProxyTestMsg(null);
  };

  const handleSaveProxy = async (acc: AccountSummary) => {
    if (disabled) return;
    const trimmed = proxyUrlDraft.trim();
    try {
      const next = await invoke<AccountsOverview>("set_account_proxy", {
        id: acc.id,
        proxyMode: proxyModeDraft,
        proxyUrl: trimmed,
        keepExistingUrl: Boolean(!trimmed && acc.hasProxyAuth),
      });
      onOverviewChange(next);
      setEditingProxyId(null);
      setProxyTestMsg(null);
    } catch (err) {
      const code = String(err);
      setProxyTestMsg({
        text: code.includes("invalid_proxy_url") ? t.invalidProxy : code,
        ok: false,
      });
    }
  };

  const handleTestProxy = async (acc: AccountSummary) => {
    if (disabled) return;
    const trimmed = proxyUrlDraft.trim();
    setProxyTestMsg({ text: t.testing, ok: null });
    try {
      const res = await invoke<NetworkTestResult>("test_network_route", {
        req: {
          accountId: acc.id,
          accountProxy: {
            proxyMode: proxyModeDraft,
            proxyUrl: trimmed,
            keepExistingUrl: Boolean(proxyModeDraft === "custom" && !trimmed && acc.hasProxyAuth),
          },
        },
      });
      if (res.ok) {
        setProxyTestMsg({
          text: `OK · ${res.latencyMs} ms${res.routeLabel ? ` · ${res.routeLabel}` : ""}`,
          ok: true,
        });
      } else if (res.blocked) {
        const blk =
          res.statusCode === 403
            ? t.geoBlocked
            : `${t.blockedHttp} ${res.statusCode}`;
        setProxyTestMsg({
          text: `${blk} · ${res.latencyMs} ms${res.routeLabel ? ` · ${res.routeLabel}` : ""}`,
          ok: false,
        });
      } else {
        setProxyTestMsg({
          text: `${t.failedPrefix} ${res.error || "unreachable"}`,
          ok: false,
        });
      }
    } catch (err) {
      const code = String(err);
      setProxyTestMsg({
        text: code.includes("invalid_proxy_url") ? t.invalidProxy : code,
        ok: false,
      });
    }
  };

  const handleGrantFolder = async (acc: AccountSummary) => {
    if (disabled) return;
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: t.pickProjectTitle,
      });
      if (typeof selected !== "string" || !selected) return;
      setOpBusy(true);
      await invoke("grant_account_folder", { id: acc.id, folder: selected });
      setBanner({ text: `${t.folderGranted} ${selected}` });
      onLog(`${t.folderGranted} ${selected}`, "success");
    } catch (err) {
      const msg = String(err);
      setBanner({ text: msg, isError: true });
      onLog(msg, "error");
    } finally {
      setOpBusy(false);
    }
  };

  const handleRepairIsolation = async (acc: AccountSummary) => {
    if (disabled) return;
    setOpBusy(true);
    setBanner({ text: t.addingWin });
    try {
      const next = await invoke<AccountsOverview>("repair_account_isolation", { id: acc.id });
      onOverviewChange(next);
      setBanner(null);
      onLog(`Isolation repaired: ${acc.id}`, "success");
    } catch (err) {
      const msg = String(err);
      setBanner({ text: msg, isError: true });
      onLog(msg, "error");
    } finally {
      setOpBusy(false);
    }
  };

  const handleToggleDefaultIsolation = async (currentlyIsolated: boolean) => {
    if (disabled) return;
    if (!confirmDefaultIso) {
      setConfirmDeleteId(null);
      setConfirmDefaultIso(true);
      return;
    }
    setConfirmDefaultIso(false);
    setOpBusy(true);
    setBanner({ text: isWin ? t.addingWin : t.addingUnix });
    try {
      const next = await invoke<AccountsOverview>("set_default_isolation", {
        enabled: !currentlyIsolated,
        purgeData: true,
      });
      onOverviewChange(next);
      setBanner(null);
      onLog(`Default isolation: ${!currentlyIsolated ? "enabled" : "native"}`, "success");
    } catch (err) {
      const msg = String(err);
      setBanner({ text: msg, isError: true });
      onLog(msg, "error");
    } finally {
      setOpBusy(false);
    }
  };

  const handleDeleteAccount = async (acc: AccountSummary) => {
    if (disabled) return;
    if (confirmDeleteId !== acc.id) {
      setConfirmDefaultIso(false);
      setConfirmDeleteId(acc.id);
      return;
    }
    setConfirmDeleteId(null);
    setOpBusy(true);
    try {
      const next = await invoke<AccountsOverview>("delete_account", {
        id: acc.id,
        purgeData: true,
      });
      onOverviewChange(next);
      if (editingProxyId === acc.id) setEditingProxyId(null);
      setBanner(null);
      onLog(`Account removed: ${acc.id}`, "info");
    } catch (err) {
      const msg = String(err);
      setBanner({ text: msg, isError: true });
      onLog(msg, "error");
    } finally {
      setOpBusy(false);
    }
  };

  return (
    <div className="tab-stack">
      {overview?.runningAntigravity && (
        <div className="inline-notice warn">{t.runningHint}</div>
      )}

      {/* Compact link to single Bypass & Network tab */}
      <section className="glass-card acc-net-strip">
        <div className="acc-net-strip-left">
          <span className="kv-label">{STRINGS[lang].net.globalRouteHint}</span>
          <span
            className="metric-chip acc-route-chip"
            title={networkOverview?.detectedRoute?.label || "Direct / VPN"}
          >
            <strong>{networkOverview?.detectedRoute?.label || "Direct / VPN"}</strong>
          </span>
        </div>
        <button
          type="button"
          className="btn btn-sm"
          disabled={disabled}
          onClick={onOpenNetworkTab}
        >
          {STRINGS[lang].net.openNetworkTabBtn}
        </button>
      </section>

      {/* Startup mode & quick add */}
      <section className="glass-card compact-card">
        <div className="kv-row">
          <span className="kv-label">{t.startupLabel}</span>
          <div className="seg-row seg-inline">
            {(
              [
                ["picker", t.startupPicker],
                ["primary", t.startupPrimary],
                ["last", t.startupLast],
              ] as [StartupMode, string][]
            ).map(([val, lbl]) => (
              <button
                key={val}
                type="button"
                className={`seg-btn ${overview?.startupMode === val ? "active" : ""}`}
                disabled={disabled}
                onClick={() => handleStartupMode(val)}
              >
                {lbl}
              </button>
            ))}
          </div>
        </div>

        {overview?.startupMode === "primary" && accounts.length > 1 && (
          <div className="kv-row kv-row-wrap">
            <span className="kv-label">{t.primaryAccount}</span>
            <div className="pill-wrap">
              {accounts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  className={`seg-btn ${overview.primaryAccountId === a.id ? "active" : ""}`}
                  disabled={disabled}
                  onClick={() => handleStartupMode("primary", a.id)}
                  title={getAccountTitle(a, t.primaryDefault)}
                >
                  {getAccountTitle(a, t.primaryDefault).slice(0, 14)}
                </button>
              ))}
            </div>
          </div>
        )}

        <form className="add-acc-row" onSubmit={handleAddAccount}>
          <input
            className="text-inp"
            type="text"
            maxLength={48}
            value={newLabel}
            onChange={(e) => setNewLabel(e.target.value)}
            placeholder={t.newPlaceholder}
            disabled={disabled}
          />
          <button type="submit" className="btn btn-sm btn-primary-sm" disabled={disabled}>
            + {t.addBtn}
          </button>
        </form>
      </section>

      {banner && (
        <div className={`inline-notice ${banner.isError ? "err" : "info"}`}>
          {banner.text}
        </div>
      )}

      {/* Profiles list */}
      <div className="section-bar">
        <span className="section-label">{t.profilesSection}</span>
        <div className="section-right">
          <span className="section-label">{accounts.length}</span>
          <button
            type="button"
            className="link-btn"
            disabled={disabled}
            onClick={() => void onRefresh()}
          >
            {t.refresh}
          </button>
        </div>
      </div>

      <section className="glass-card modules-card">
        {accounts.map((acc) => {
          const isDefault = acc.id === "default";
          const title = getAccountTitle(acc, t.primaryDefault);
          const subtitle =
            acc.email || (isDefault && !acc.isolated ? t.primarySession : t.signInOnOpen);
          const isEditingName = editingNameId === acc.id;
          const isEditingProxy = editingProxyId === acc.id;

          return (
            <div key={acc.id} className="module-item">
              <div className="acc-row">
                <div className="acc-left">
                  <span className={`acc-av ${acc.isolated ? "iso" : ""}`}>
                    {getInitials(title)}
                  </span>
                  <div className="acc-meta">
                    {isEditingName ? (
                      <input
                        className="text-inp text-inp-sm"
                        autoFocus
                        maxLength={48}
                        value={nameDraft}
                        onChange={(e) => setNameDraft(e.target.value)}
                        onBlur={() => void commitRename(acc.id)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            e.preventDefault();
                            void commitRename(acc.id);
                          } else if (e.key === "Escape") {
                            setEditingNameId(null);
                          }
                        }}
                      />
                    ) : (
                      <div className="acc-title-line">
                        <span className="acc-title" title={title}>{title}</span>
                        {acc.tier && <span className="mini-tag accent">{acc.tier}</span>}
                      </div>
                    )}
                    <div className="acc-sub-line">
                      <span className="acc-sub" title={subtitle}>{subtitle}</span>
                      {isDefault && !acc.isolated ? (
                        <span className="mini-tag">{t.primaryDefault}</span>
                      ) : isWin && acc.isolationMode === "winuser" ? (
                        acc.isolationReady && acc.winUser ? (
                          <span className="mini-tag">{acc.winUser}</span>
                        ) : (
                          <span className="mini-tag warn">{t.needsRepair}</span>
                        )
                      ) : (
                        <span className="mini-tag">{t.isolatedProfile}</span>
                      )}
                      {acc.proxyMode === "custom" && acc.proxyRedactedUrl && (
                        <span className="mini-tag accent" title={acc.proxyRedactedUrl}>
                          {acc.proxyRedactedUrl}
                        </span>
                      )}
                      {acc.proxyMode === "direct" && (
                        <span className="mini-tag accent">{t.proxyDirect}</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="acc-acts">
                  {isWin && acc.isolated && !acc.isolationReady && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={disabled}
                      title={t.repairBtnTip}
                      onClick={() => void handleRepairIsolation(acc)}
                    >
                      {t.repairBtn}
                    </button>
                  )}

                  {isWin && acc.isolated && acc.isolationReady && acc.winUser && (
                    <button
                      type="button"
                      className="icon-btn"
                      disabled={disabled}
                      title={t.folderBtnTip}
                      onClick={() => void handleGrantFolder(acc)}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z" />
                      </svg>
                    </button>
                  )}

                  {isDefault && (
                    <button
                      type="button"
                      className={`icon-btn ${confirmDefaultIso ? "danger text-btn" : ""} ${acc.isolated ? "active" : ""}`}
                      disabled={disabled}
                      title={acc.isolated ? t.isolateOffTip : t.isolateOnTip}
                      onClick={() => void handleToggleDefaultIsolation(acc.isolated)}
                    >
                      {confirmDefaultIso ? (
                        acc.isolated ? t.isolateConfirmOff : t.isolateConfirmOn
                      ) : (
                        <svg width="13" height="13" viewBox="0 0 24 24" fill={acc.isolated ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
                        </svg>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    className={`icon-btn ${isEditingProxy || acc.proxyMode !== "inherit" ? "active" : ""}`}
                    disabled={disabled}
                    title={t.proxyBtnTip}
                    onClick={() => openProxyEditor(acc)}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10" />
                      <line x1="2" y1="12" x2="22" y2="12" />
                      <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                    </svg>
                  </button>

                  <button
                    type="button"
                    className="icon-btn"
                    disabled={disabled}
                    title={t.renameBtnTip}
                    onClick={() => {
                      setConfirmDeleteId(null);
                      setConfirmDefaultIso(false);
                      setEditingNameId(acc.id);
                      setNameDraft(acc.customLabel || acc.displayName || "");
                    }}
                  >
                    <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M12 20h9" />
                      <path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z" />
                    </svg>
                  </button>

                  {!isDefault && (
                    <button
                      type="button"
                      className={`icon-btn danger ${confirmDeleteId === acc.id ? "text-btn" : ""}`}
                      disabled={disabled}
                      title={t.deleteTip}
                      onClick={() => void handleDeleteAccount(acc)}
                    >
                      {confirmDeleteId === acc.id ? (
                        t.deleteConfirm
                      ) : (
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <polyline points="3 6 5 6 21 6" />
                          <path d="M19 6l-1 14H6L5 6" />
                          <path d="M10 11v6M14 11v6" />
                        </svg>
                      )}
                    </button>
                  )}
                </div>
              </div>

              {isEditingProxy && (
                <div className="acc-proxy-strip">
                  <div className="seg-row seg-inline">
                    {(
                      [
                        ["inherit", t.proxyGlobal],
                        ["direct", t.proxyDirect],
                        ["custom", t.proxyCustom],
                      ] as [AccountProxyMode, string][]
                    ).map(([m, lbl]) => (
                      <button
                        key={m}
                        type="button"
                        className={`seg-btn ${proxyModeDraft === m ? "active" : ""}`}
                        onClick={() => setProxyModeDraft(m)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>

                  {proxyModeDraft === "custom" && (
                    <input
                      className="text-inp"
                      type="text"
                      maxLength={512}
                      value={proxyUrlDraft}
                      onChange={(e) => setProxyUrlDraft(e.target.value)}
                      placeholder={
                        acc.hasProxyAuth && acc.proxyRedactedUrl
                          ? t.savedKeepPlaceholder.replace("{url}", acc.proxyRedactedUrl)
                          : "socks5://user:pass@host:port"
                      }
                    />
                  )}

                  {proxyTestMsg && (
                    <div
                      className={`status-banner ${
                        proxyTestMsg.ok === true
                          ? "ok"
                          : proxyTestMsg.ok === false
                          ? "err"
                          : "dim"
                      }`}
                    >
                      <span className="status-banner-dot" />
                      <span className="status-banner-text">{proxyTestMsg.text}</span>
                    </div>
                  )}

                  <div className="acc-proxy-foot">
                    <div className="acc-proxy-btns">
                      <button
                        type="button"
                        className="btn btn-sm"
                        disabled={disabled}
                        onClick={() => void handleTestProxy(acc)}
                      >
                        {t.test}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary-sm"
                        disabled={disabled}
                        onClick={() => void handleSaveProxy(acc)}
                      >
                        {t.save}
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => {
                          setEditingProxyId(null);
                          setProxyTestMsg(null);
                        }}
                      >
                        {t.cancel}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </section>
    </div>
  );
}
