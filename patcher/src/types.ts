export interface RunningProcess {
  pid: number;
  name: string;
}

export interface IntegrationProduct {
  id: string;
  label: string;
  path: string;
  binaryPath: string;
  isPrimary: boolean;
  installed: boolean;
  asarSupported: boolean;
  asarPatched: boolean;
  binaryState: string; // "patched" | "original" | "partial" | "signature_missing" | "missing"
  note: string;
}

export interface ExternalUnlockerConflict {
  found: boolean;
  details: string[];
  proxyUrl: string;
}

export interface PatcherStatus {
  antigravityPath: string;
  customizationFound: boolean;
  version: string;
  state: "patched" | "original" | "corrupted" | "not_found";
  binaryState: string;
  hasBackup: boolean;
  asarSize: number;
  wallpaperPath: string;
  wallpaperCount: number;
  runningProcesses: RunningProcess[];
  installedAt: string | null;
  autoPatch: boolean;
  patchDeclined: boolean;
  updatePending: boolean;
  integrations: IntegrationProduct[];
  externalConflict: ExternalUnlockerConflict;
}

export interface ModuleOptions {
  antigravityPath: string;
  wallpaper: boolean;
  wallpaperDir: string;
  media: boolean;
  context: boolean;
  i18n: boolean;
  accounts: boolean;
  smartNetwork: boolean;
  bypass400: boolean;
  loginUnlock: boolean;
  autoPatch: boolean;
}

export interface AutoPatchResult {
  ran: boolean;
  updated: boolean;
  message: string;
  level: "info" | "success" | "warn" | "error";
}

export interface DiagnosticsResult {
  writePermission: boolean;
  canElevate?: boolean;
  dryRunPassed: boolean;
  errors: string[];
  backupExists: boolean;
  runningProcesses: RunningProcess[];
}

export interface ProgressEvent {
  stage: string;
  percent: number;
  level: "info" | "success" | "warn" | "error";
}

export interface LogLine {
  id: number;
  time: string;
  text: string;
  level: "info" | "success" | "warn" | "error";
}

export interface ThemeHint {
  backdropDataUrl: string | null;
  accentRgb: string | null;
}

export type PatcherTab = "patcher" | "network" | "accounts";
export type StartupMode = "picker" | "primary" | "last";
export type AccountProxyMode = "inherit" | "direct" | "custom";
export type NetworkMode = "auto" | "dns_ai" | "direct" | "custom";

export interface AccountSummary {
  id: string;
  customLabel: string;
  displayName: string;
  email: string;
  tier: string;
  isolationMode: string;
  isolated: boolean;
  winUser: string;
  geminiDir: string;
  isolationReady: boolean;
  proxyMode: AccountProxyMode;
  proxyRedactedUrl: string;
  hasProxyUrl: boolean;
  hasProxyAuth: boolean;
  createdAt: number;
  lastUsedAt: number;
}

export interface AccountsOverview {
  accounts: AccountSummary[];
  startupMode: StartupMode;
  primaryAccountId: string;
  platform: string;
  runningAntigravity: boolean;
}

export interface NetworkConfigDto {
  enabled: boolean;
  mode: NetworkMode;
  customProxyUrl: string;
  customProxyRedacted: string;
  hasCustomProxyAuth: boolean;
  hasCustomProxy: boolean;
  bypass400: boolean;
  loginUnlock: boolean;
  dnsAiEnabled: boolean;
  dnsRotation: boolean;
  customDnsServers: string[];
  dnsProviderOrder: string[];
}

export interface DetectedRouteDto {
  kind: string;
  label: string;
  proxyUrl: string;
}

export interface NetEventEntry {
  ts: number;
  level: "info" | "success" | "warn" | "error" | string;
  text: string;
  route: string;
}

export interface NetworkTelemetryDto {
  lastModelAnswerAt: number;
  lastModelAnswerRoute: string;
  lastTestAt: number;
  lastTestOk: boolean | null;
  lastTestLatencyMs: number;
  lastTestRoute: string;
  lastRefusal400At: number;
  refusalCount10m: number;
  statusHint: string;
  statusModel: string;
  events: NetEventEntry[];
}

export interface DnsAiCacheDto {
  serial: number;
  endpointsCount: number;
  updatedAt: number;
}

export interface NetworkOverview {
  config: NetworkConfigDto;
  detectedRoute: DetectedRouteDto;
  serviceState: "active" | "bypass_off" | "conflict" | "stopped" | string;
  externalConflict: ExternalUnlockerConflict;
  telemetry: NetworkTelemetryDto;
  dnsAiCache: DnsAiCacheDto;
  platform: string;
}

export interface NetworkTestResult {
  ok: boolean;
  reachable: boolean;
  blocked: boolean;
  latencyMs: number;
  statusCode: number;
  routeKind: string;
  routeLabel: string;
  resolvedProxy: string;
  error: string;
}

export interface StandaloneVerifyResult {
  asarPatched: boolean;
  binaryPatched: boolean;
  binaryState: string;
  oauthOk: boolean;
  oauthDetail: string;
  apiOk: boolean;
  apiBlocked400: boolean;
  apiStatusCode: number;
  apiLatencyMs: number;
  apiRoute: string;
  apiError: string;
  dnsAiSuggestionOk: boolean | null;
  hostsConflict: boolean;
  externalConflict: ExternalUnlockerConflict;
  readyToDisableOldUnlocker: boolean;
}
