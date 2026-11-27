import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { STRINGS, type UiLang } from "./i18n";
import type {
  IntegrationProduct,
  NetworkMode,
  NetworkOverview,
  NetworkTestResult,
  PatcherStatus,
  StandaloneVerifyResult,
} from "./types";

interface BypassNetworkTabProps {
  lang: UiLang;
  status: PatcherStatus;
  overview: NetworkOverview | null;
  busyGlobal: boolean;
  onRefreshStatus: () => Promise<void>;
  onOverviewChange: (next: NetworkOverview) => void;
  onLog: (msg: string, level?: "info" | "success" | "warn" | "error") => void;
}

function formatAgo(tsSec: number, lang: UiLang): string {
  const t = STRINGS[lang].net;
  if (!tsSec || tsSec <= 0) return t.noData;
  const diff = Math.max(0, Math.floor(Date.now() / 1000) - tsSec);
  if (diff < 45) return t.justNow;
  const mins = Math.floor(diff / 60);
  if (mins < 60) return t.minAgo.replace("{n}", String(mins));
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return t.hrAgo.replace("{n}", String(hrs));
  return new Date(tsSec * 1000).toLocaleDateString(lang === "en" ? "en-US" : "ru-RU");
}

function formatEventTime(tsSec: number, lang: UiLang): string {
  if (!tsSec) return "--:--:--";
  return new Date(tsSec * 1000).toLocaleTimeString(lang === "en" ? "en-US" : "ru-RU", {
    hour12: false,
  });
}

export function BypassNetworkTab({
  lang,
  status,
  overview,
  busyGlobal,
  onRefreshStatus,
  onOverviewChange,
  onLog,
}: BypassNetworkTabProps) {
  const t = STRINGS[lang].net;
  const cfg = overview?.config;

  const [mode, setMode] = useState<NetworkMode>(cfg?.mode ?? "auto");
  const [proxyUrl, setProxyUrl] = useState(
    cfg?.hasCustomProxyAuth ? "" : cfg?.customProxyUrl ?? ""
  );
  const [bypass400, setBypass400] = useState(cfg?.bypass400 ?? true);
  const [loginUnlock, setLoginUnlock] = useState(cfg?.loginUnlock ?? true);
  const [dnsAiEnabled, setDnsAiEnabled] = useState(cfg?.dnsAiEnabled ?? false);
  const [dnsRotation, setDnsRotation] = useState(cfg?.dnsRotation ?? false);
  const [customDnsText, setCustomDnsText] = useState(
    cfg?.customDnsServers?.join(" ") ?? ""
  );
  const [dirty, setDirty] = useState(false);
  const [testing, setTesting] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyRes, setVerifyRes] = useState<StandaloneVerifyResult | null>(null);
  const [saving, setSaving] = useState(false);
  const [workingAction, setWorkingAction] = useState(false);
  const [deactivateOpen, setDeactivateOpen] = useState(false);
  const [revertAsarChecked, setRevertAsarChecked] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{
    text: string;
    kind: "ok" | "err" | "dim";
  } | null>(null);

  useEffect(() => {
    if (!cfg || dirty) return;
    setMode(cfg.mode);
    setProxyUrl(cfg.hasCustomProxyAuth ? "" : cfg.customProxyUrl || "");
    setBypass400(cfg.bypass400 ?? true);
    setLoginUnlock(cfg.loginUnlock ?? true);
    setDnsAiEnabled(cfg.dnsAiEnabled ?? false);
    setDnsRotation(cfg.dnsRotation ?? false);
    setCustomDnsText((cfg.customDnsServers || []).join(" "));
  }, [cfg, dirty]);

  const buildPayload = (overrides?: Partial<{
    mode: NetworkMode;
    customProxyUrl: string;
    keepExistingProxy: boolean;
    dnsAiEnabled: boolean;
  }>) => {
    const activeMode = overrides?.mode ?? mode;
    const trimmedUrl = overrides?.customProxyUrl ?? proxyUrl.trim();
    const customDnsServers = customDnsText
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean);
    const activeDnsAi =
      overrides?.dnsAiEnabled ??
      (activeMode === "dns_ai" && customDnsServers.length === 0 ? true : dnsAiEnabled);
    return {
      enabled: bypass400 || loginUnlock || activeMode !== "auto",
      mode: activeMode,
      customProxyUrl: trimmedUrl,
      keepExistingProxy:
        overrides?.keepExistingProxy ?? Boolean(!trimmedUrl && cfg?.hasCustomProxyAuth),
      bypass400,
      loginUnlock,
      dnsAiEnabled: activeDnsAi,
      dnsRotation,
      customDnsServers,
    };
  };

  const formatError = (raw: string): string => {
    if (raw.includes("invalid_proxy_url")) return t.errInvalidProxy;
    if (raw.includes("invalid_custom_dns")) return t.errInvalidDns;
    return raw;
  };

  const handleSave = async (customReq?: ReturnType<typeof buildPayload>) => {
    if (busyGlobal || saving || workingAction) return;
    setSaving(true);
    setStatusMsg(null);
    try {
      const next = await invoke<NetworkOverview>("save_network_settings", {
        req: customReq ?? buildPayload(),
      });
      onOverviewChange(next);
      setDirty(false);
      setStatusMsg({ text: t.savedMsg, kind: "ok" });
      onLog(t.savedMsg, "success");
    } catch (err) {
      const msg = formatError(String(err));
      setStatusMsg({ text: msg, kind: "err" });
      onLog(msg, "error");
    } finally {
      setSaving(false);
    }
  };

  const handleClearCustomProxy = async () => {
    setProxyUrl("");
    setDirty(false);
    const nextMode: NetworkMode = mode === "custom" ? "auto" : mode;
    setMode(nextMode);
    await handleSave(
      buildPayload({
        mode: nextMode,
        customProxyUrl: "",
        keepExistingProxy: false,
      })
    );
  };

  const handleTest = async () => {
    if (busyGlobal || testing || workingAction) return;
    setTesting(true);
    setStatusMsg({ text: t.testing, kind: "dim" });
    try {
      const res = await invoke<NetworkTestResult>("test_network_route", {
        req: {
          accountId: "default",
          networkConfig: buildPayload(),
        },
      });
      if (res.ok) {
        const msg = `${t.connected} · ${res.latencyMs} ms${res.routeLabel ? ` · ${res.routeLabel}` : ""}`;
        setStatusMsg({ text: msg, kind: "ok" });
        onLog(msg, "success");
      } else if (res.blocked) {
        const blk = t.geoBlocked.replace("{code}", String(res.statusCode || 403));
        const msg = `${blk} · ${res.latencyMs} ms${res.routeLabel ? ` · ${res.routeLabel}` : ""}`;
        setStatusMsg({ text: msg, kind: "err" });
        onLog(msg, "warn");
      } else {
        const msg = `${t.connFailed} ${res.error || "unreachable"}`;
        setStatusMsg({ text: msg, kind: "err" });
        onLog(msg, "error");
      }
      const nextOv = await invoke<NetworkOverview>("get_network_overview");
      onOverviewChange(nextOv);
    } catch (err) {
      setStatusMsg({ text: formatError(String(err)), kind: "err" });
    } finally {
      setTesting(false);
    }
  };

  const handleVerifyStandalone = async () => {
    if (busyGlobal || verifying || workingAction) return;
    setVerifying(true);
    setStatusMsg({ text: t.verifyingStandalone, kind: "dim" });
    try {
      const res = await invoke<StandaloneVerifyResult>("verify_standalone_bypass", {
        networkConfig: buildPayload(),
      });
      setVerifyRes(res);
      setStatusMsg(null);
      onLog(
        res.readyToDisableOldUnlocker ? t.verdictReady : t.verdictNeedFix,
        res.readyToDisableOldUnlocker ? "success" : "warn"
      );
      const nextOv = await invoke<NetworkOverview>("get_network_overview");
      onOverviewChange(nextOv);
    } catch (err) {
      const msg = formatError(String(err));
      setStatusMsg({ text: msg, kind: "err" });
      onLog(msg, "error");
    } finally {
      setVerifying(false);
    }
  };

  const handleToggleAutoPatch = async (enabled: boolean) => {
    if (busyGlobal || workingAction) return;
    setWorkingAction(true);
    try {
      await invoke("set_auto_patch", { enabled });
      await onRefreshStatus();
    } catch (err) {
      onLog(String(err), "error");
    } finally {
      setWorkingAction(false);
    }
  };

  const handleIntegrationAction = async (prod: IntegrationProduct) => {
    if (!prod.binaryPath || busyGlobal || workingAction) return;
    setWorkingAction(true);
    try {
      const enable = prod.binaryState !== "patched";
      await invoke("patch_integration_binary", {
        binaryPath: prod.binaryPath,
        enable,
      });
      await onRefreshStatus();
      setVerifyRes(null);
      onLog(`${prod.label}: ${enable ? t.binPatched : t.binOriginal}`, "success");
    } catch (err) {
      onLog(String(err), "error");
    } finally {
      setWorkingAction(false);
    }
  };

  const handleCleanupConflict = async () => {
    if (busyGlobal || workingAction) return;
    setWorkingAction(true);
    try {
      await invoke("cleanup_unlocker_conflict");
      const [nextOv] = await Promise.all([
        invoke<NetworkOverview>("get_network_overview"),
        onRefreshStatus(),
      ]);
      onOverviewChange(nextOv);
      setVerifyRes(null);
      setStatusMsg({ text: t.cleanupConflictDone, kind: "ok" });
      onLog(t.cleanupConflictDone, "success");
    } catch (err) {
      onLog(String(err), "error");
    } finally {
      setWorkingAction(false);
    }
  };

  const handleFullDeactivate = async () => {
    if (busyGlobal || workingAction) return;
    setWorkingAction(true);
    setDeactivateOpen(false);
    try {
      await invoke("full_deactivate", {
        revertAsar: revertAsarChecked,
        cleanExternal: true,
      });
      const [nextOv] = await Promise.all([
        invoke<NetworkOverview>("get_network_overview"),
        onRefreshStatus(),
      ]);
      onOverviewChange(nextOv);
      setVerifyRes(null);
      setDirty(false);
      setStatusMsg({ text: t.deactivatedMsg, kind: "dim" });
      onLog(t.deactivatedMsg, "info");
    } catch (err) {
      const msg = String(err);
      setStatusMsg({ text: msg, kind: "err" });
      onLog(msg, "error");
    } finally {
      setWorkingAction(false);
    }
  };

  const svcState = overview?.serviceState || "active";
  const svcDotClass =
    svcState === "active"
      ? "patched"
      : svcState === "conflict"
      ? "corrupted"
      : "original";
  const svcText =
    svcState === "active"
      ? t.stateActive
      : svcState === "conflict"
      ? t.stateConflict
      : svcState === "bypass_off"
      ? t.stateOff
      : t.stateStopped;

  const tele = overview?.telemetry;
  const events = tele?.events || [];
  const hintBanner =
    tele?.statusHint === "refused_400"
      ? t.hintRefused400
      : tele?.statusHint === "unauthorized_401"
      ? t.hintUnauth401
      : tele?.statusHint === "quota_429"
      ? t.hintQuota429
      : tele?.statusHint === "overload_503"
      ? t.hintOverload503
      : "";

  const integrations = status.integrations || [];
  const primaryInteg = integrations.find((p) => p.isPrimary) || null;
  const conflict = overview?.externalConflict || status.externalConflict;
  const modeHint =
    mode === "dns_ai"
      ? t.modeHintDnsAi
      : mode === "direct"
      ? t.modeHintDirect
      : mode === "custom"
      ? t.modeHintCustom
      : t.modeHintAuto;

  return (
    <div className="net-page">
      {/* Status & Standalone Readiness Verification */}
      <section className="glass-card target-card">
        <div className="net-tab-head">
          <div className="target-title-wrap">
            <span className="target-title">{t.statusTitle}</span>
            <span className={`status-pill ${svcDotClass}`}>
              <span className="status-pill-dot" />
              {svcText}
            </span>
          </div>
          <button
            type="button"
            className="btn btn-sm btn-primary-sm"
            disabled={busyGlobal || verifying || workingAction}
            onClick={() => void handleVerifyStandalone()}
          >
            {verifying ? "..." : t.verifyStandaloneBtn}
          </button>
        </div>

        <div className="metrics-row">
          {overview?.detectedRoute?.label && (
            <span
              className="metric-chip acc-route-chip"
              title={overview.detectedRoute.label}
            >
              {t.routeLabel} <strong>{overview.detectedRoute.label}</strong>
            </span>
          )}
          <span className={`metric-chip ${tele?.lastModelAnswerAt ? "ok" : ""}`}>
            {t.lastAnswerLabel}{" "}
            <strong>{formatAgo(tele?.lastModelAnswerAt || 0, lang)}</strong>
          </span>
          <span
            className={`metric-chip ${
              tele?.lastTestOk === true ? "ok" : tele?.lastTestOk === false ? "warn" : ""
            }`}
          >
            {t.lastTestLabel}{" "}
            <strong>
              {tele?.lastTestAt
                ? `${formatAgo(tele.lastTestAt, lang)}${
                    tele.lastTestLatencyMs ? ` · ${tele.lastTestLatencyMs} ms` : ""
                  }`
                : t.noData}
            </strong>
          </span>
        </div>

        {hintBanner && <div className="inline-notice warn">{hintBanner}</div>}

        {conflict?.found && (
          <div className="inline-notice warn conflict-row">
            <span>
              {t.conflictBanner.replace("{details}", conflict.details.join(", "))}
            </span>
            <button
              type="button"
              className="btn btn-sm"
              disabled={busyGlobal || workingAction}
              onClick={() => void handleCleanupConflict()}
            >
              {t.cleanupConflictBtn}
            </button>
          </div>
        )}

        {verifyRes && (
          <div className="verify-box">
            <div className="verify-title">{t.verifyChecklistTitle}</div>
            <div className="verify-list">
              <div className="verify-row">
                <span className={`verify-badge ${verifyRes.asarPatched && verifyRes.binaryPatched ? "ok" : "err"}`}>
                  {verifyRes.asarPatched && verifyRes.binaryPatched ? "OK" : "NO"}
                </span>
                <span className="verify-label">{t.checkAsarLs}</span>
                <span className="verify-detail">
                  {verifyRes.asarPatched ? t.asarPatched : t.asarOriginal} ·{" "}
                  {verifyRes.binaryPatched ? t.binPatched : verifyRes.binaryState}
                </span>
                {!verifyRes.binaryPatched && primaryInteg?.binaryPath && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busyGlobal || workingAction}
                    onClick={() => void handleIntegrationAction(primaryInteg)}
                  >
                    {t.patchPrimaryLsBtn}
                  </button>
                )}
              </div>

              <div className="verify-row">
                <span className={`verify-badge ${verifyRes.oauthOk ? "ok" : "err"}`}>
                  {verifyRes.oauthOk ? "OK" : "NO"}
                </span>
                <span className="verify-label">{t.checkOauth}</span>
                <span className="verify-detail" title={verifyRes.oauthDetail}>
                  {verifyRes.oauthDetail}
                </span>
              </div>

              <div className="verify-row">
                <span className={`verify-badge ${verifyRes.apiOk ? "ok" : "err"}`}>
                  {verifyRes.apiOk ? "OK" : "NO"}
                </span>
                <span className="verify-label">{t.checkApi400}</span>
                <span
                  className="verify-detail"
                  title={verifyRes.apiError || verifyRes.apiRoute}
                >
                  {verifyRes.apiOk
                    ? `HTTP ${verifyRes.apiStatusCode} · ${verifyRes.apiLatencyMs} ms · ${verifyRes.apiRoute}`
                    : verifyRes.apiError || `HTTP ${verifyRes.apiStatusCode}`}
                </span>
              </div>

              <div className="verify-row">
                <span className={`verify-badge ${verifyRes.externalConflict.found || verifyRes.hostsConflict ? "warn" : "ok"}`}>
                  {verifyRes.externalConflict.found || verifyRes.hostsConflict ? "!" : "OK"}
                </span>
                <span className="verify-label">{t.checkConflicts}</span>
                <span className="verify-detail">
                  {verifyRes.externalConflict.found
                    ? verifyRes.externalConflict.details.join(", ")
                    : verifyRes.hostsConflict
                    ? t.hostsConflictTag
                    : t.cleanTag}
                </span>
              </div>
            </div>

            <div
              className={`status-banner ${
                verifyRes.readyToDisableOldUnlocker
                  ? "ok"
                  : verifyRes.dnsAiSuggestionOk
                  ? "dim"
                  : "err"
              }`}
            >
              <span className="status-banner-dot" />
              <span className="status-banner-text">
                {verifyRes.readyToDisableOldUnlocker
                  ? t.verdictReady
                  : verifyRes.dnsAiSuggestionOk
                  ? t.verdictDnsSuggestion
                  : t.verdictNeedFix}
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Main Network & Bypass Settings Card */}
      <section className="glass-card net-tab-card">
        <div className="net-tab-head">
          <span className="target-title" style={{ fontSize: 14 }}>
            {t.bypassSection}
          </span>
          <div className="net-tab-btns">
            {cfg?.hasCustomProxy && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={busyGlobal || saving || workingAction}
                onClick={() => void handleClearCustomProxy()}
              >
                {t.clearProxyBtn}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={busyGlobal || testing || workingAction}
              onClick={() => void handleTest()}
            >
              {t.testBtn}
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary-sm"
              disabled={busyGlobal || saving || workingAction}
              onClick={() => void handleSave()}
            >
              {t.saveBtn}
            </button>
          </div>
        </div>

        <div className="seg-row">
          {(
            [
              ["auto", t.modeAuto],
              ["custom", t.modeCustom],
              ["dns_ai", t.modeDnsAi],
              ["direct", t.modeDirect],
            ] as [NetworkMode, string][]
          ).map(([val, lbl]) => (
            <button
              key={val}
              type="button"
              className={`seg-btn ${mode === val ? "active" : ""}`}
              disabled={busyGlobal}
              onClick={() => {
                setMode(val);
                if (val === "dns_ai" && !customDnsText.trim()) {
                  setDnsAiEnabled(true);
                }
                setDirty(true);
              }}
            >
              {lbl}
            </button>
          ))}
        </div>

        <div className="field-hint">{modeHint}</div>

        {mode === "custom" && (
          <input
            className="text-inp"
            type="text"
            maxLength={512}
            value={proxyUrl}
            disabled={busyGlobal}
            onChange={(e) => {
              setProxyUrl(e.target.value);
              setDirty(true);
            }}
            placeholder={
              cfg?.hasCustomProxyAuth && cfg.customProxyRedacted
                ? t.savedKeepPlaceholder.replace("{url}", cfg.customProxyRedacted)
                : t.proxyPlaceholder
            }
          />
        )}

        <div className="bypass-toggles-grid">
          <label className="toggle-line">
            <span>{t.toggleBypass400}</span>
            <input
              type="checkbox"
              className="switch"
              checked={bypass400}
              disabled={busyGlobal}
              onChange={(e) => {
                setBypass400(e.target.checked);
                setDirty(true);
              }}
            />
          </label>
          <label className="toggle-line">
            <span>{t.toggleLoginUnlock}</span>
            <input
              type="checkbox"
              className="switch"
              checked={loginUnlock}
              disabled={busyGlobal}
              onChange={(e) => {
                setLoginUnlock(e.target.checked);
                setDirty(true);
              }}
            />
          </label>
          <label className="toggle-line">
            <span>{t.toggleAutoPatch}</span>
            <input
              type="checkbox"
              className="switch"
              checked={status.autoPatch}
              disabled={busyGlobal || workingAction}
              onChange={(e) => void handleToggleAutoPatch(e.target.checked)}
            />
          </label>
        </div>

        <details className="net-adv-details">
          <summary>{t.advancedSummary}</summary>
          <div className="net-adv-inner">
            <label className="toggle-line">
              <span>
                {t.dnsAiToggle}
                {overview?.dnsAiCache?.endpointsCount ? (
                  <span className="mini-tag" style={{ marginLeft: 8 }}>
                    {t.dnsAiMeta
                      .replace("{count}", String(overview.dnsAiCache.endpointsCount))
                      .replace("{serial}", String(overview.dnsAiCache.serial))}
                  </span>
                ) : null}
              </span>
              <input
                type="checkbox"
                className="switch"
                checked={dnsAiEnabled}
                disabled={busyGlobal}
                onChange={(e) => {
                  setDnsAiEnabled(e.target.checked);
                  setDirty(true);
                }}
              />
            </label>

            <label className="toggle-line">
              <span>{t.dnsRotToggle}</span>
              <input
                type="checkbox"
                className="switch"
                checked={dnsRotation}
                disabled={busyGlobal}
                onChange={(e) => {
                  setDnsRotation(e.target.checked);
                  setDirty(true);
                }}
              />
            </label>

            <div className="field-block">
              <span className="field-label">{t.customDnsLabel}</span>
              <input
                className="text-inp"
                type="text"
                maxLength={512}
                value={customDnsText}
                disabled={busyGlobal}
                onChange={(e) => {
                  setCustomDnsText(e.target.value);
                  setDirty(true);
                }}
                placeholder={t.customDnsPlaceholder}
              />
            </div>
          </div>
        </details>

        {statusMsg && (
          <div className={`status-banner ${statusMsg.kind}`}>
            <span className="status-banner-dot" />
            <span className="status-banner-text">{statusMsg.text}</span>
          </div>
        )}

        <div className="net-tab-foot" style={{ justifyContent: "space-between" }}>
          <span className="field-hint">
            {cfg?.hasCustomProxyAuth && cfg.customProxyRedacted
              ? cfg.customProxyRedacted
              : ""}
          </span>
          <button
            type="button"
            className="btn btn-sm btn-danger-soft"
            disabled={busyGlobal || workingAction}
            onClick={() => setDeactivateOpen(true)}
          >
            {t.deactivateBtn}
          </button>
        </div>
      </section>

      {/* Product Integration Card */}
      {integrations.length > 0 && (
        <section className="glass-card compact-card">
          <div className="kv-row">
            <span className="kv-label" style={{ color: "var(--text)", fontWeight: 500 }}>
              {t.integrationTitle}
            </span>
          </div>
          <div className="integ-list">
            {integrations.map((prod) => {
              const binOk = prod.binaryState === "patched";
              const binLabel =
                prod.binaryState === "patched"
                  ? t.binPatched
                  : prod.binaryState === "partial"
                  ? t.binPartial
                  : prod.binaryState === "signature_missing"
                  ? t.binSigMissing
                  : t.binOriginal;
              return (
                <div key={`${prod.id}:${prod.path}`} className="integ-row">
                  <div className="integ-meta">
                    <div className="integ-title-row">
                      <span className="integ-name">{prod.label}</span>
                      {prod.isPrimary && (
                        <span className="mini-tag accent">{t.primaryTag}</span>
                      )}
                    </div>
                    <div className="integ-tags">
                      {prod.asarSupported && (
                        <span className={`mini-tag ${prod.asarPatched ? "accent" : ""}`}>
                          {prod.asarPatched ? t.asarPatched : t.asarOriginal}
                        </span>
                      )}
                      {prod.installed && (
                        <span className={`mini-tag ${binOk ? "accent" : "warn"}`}>
                          {binLabel}
                        </span>
                      )}
                    </div>
                  </div>
                  {prod.installed && prod.binaryPath && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={
                        busyGlobal ||
                        workingAction ||
                        prod.binaryState === "signature_missing"
                      }
                      onClick={() => void handleIntegrationAction(prod)}
                    >
                      {binOk ? t.unpatchBinBtn : t.patchBinBtn}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Live Event Journal */}
      <section className="glass-card compact-card">
        <div className="kv-row">
          <span className="kv-label" style={{ color: "var(--text)", fontWeight: 500 }}>
            {t.journalTitle}
          </span>
        </div>
        <div className="net-journal">
          {events.length === 0 ? (
            <div className="field-hint">{t.journalEmpty}</div>
          ) : (
            events
              .slice(-15)
              .reverse()
              .map((ev, idx) => (
                <div key={`${ev.ts}:${idx}`} className={`log-line ${ev.level}`}>
                  <span className="log-time">{formatEventTime(ev.ts, lang)}</span>
                  <span>
                    {ev.text}
                    {ev.route ? ` · ${ev.route}` : ""}
                  </span>
                </div>
              ))
          )}
        </div>
      </section>

      {/* Deactivation Confirm Modal */}
      {deactivateOpen && (
        <div
          className="drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDeactivateOpen(false);
          }}
        >
          <div className="confirm-modal" role="dialog" aria-modal="true">
            <span className="drawer-title">{t.deactivateTitle}</span>
            <p className="field-hint" style={{ marginTop: 8, marginBottom: 12 }}>
              {t.deactivateDesc}
            </p>
            <label className="toggle-line" style={{ marginBottom: 14 }}>
              <span>{t.deactivateRevertAsar}</span>
              <input
                type="checkbox"
                className="switch"
                checked={revertAsarChecked}
                onChange={(e) => setRevertAsarChecked(e.target.checked)}
              />
            </label>
            <div className="drawer-actions" style={{ justifyContent: "flex-end" }}>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDeactivateOpen(false)}
              >
                {t.deactivateCancel}
              </button>
              <button
                type="button"
                className="btn btn-sm btn-danger-soft"
                onClick={() => void handleFullDeactivate()}
              >
                {t.deactivateConfirm}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
