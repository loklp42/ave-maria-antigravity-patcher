export interface RunningProcess {
  pid: number;
  name: string;
}

export interface PatcherStatus {
  antigravityPath: string;
  customizationFound: boolean;
  version: string;
  targetAntigravityVersion: string;
  installedPatcherVersion?: string | null;
  state: "patched" | "original" | "corrupted" | "not_found";
  hasBackup: boolean;
  asarSize: number;
  wallpaperPath: string;
  wallpaperCount: number;
  runningProcesses: RunningProcess[];
  installedAt: string | null;
  writePermission: boolean;
  canElevate: boolean;
  canRelaunchAdmin: boolean;
}

export interface ModuleOptions {
  antigravityPath: string;
  wallpaper: boolean;
  wallpaperDir: string;
  media: boolean;
  context: boolean;
  i18n: boolean;
  accounts: boolean;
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
  radiusPx?: number | null;
}

export interface PatcherUiSettings {
  lang?: "ru" | "en";
  scale?: number;
  backdropMode?: "wallpaper" | "gradient" | "solid";
  devMode?: boolean;
  antigravityPath?: string;
  wallpaperDir?: string;
  modules?: Partial<Pick<ModuleOptions, "wallpaper" | "media" | "context" | "i18n" | "accounts">>;
}

export interface UpdateCheckResult {
  status: "up_to_date" | "update_available" | "offline" | string;
  currentVersion: string;
  latestVersion: string | null;
  hasUpdate: boolean;
  releaseUrl: string;
  downloadUrl?: string | null;
  assetName?: string | null;
  releaseNotes: string | null;
  checkedAt: string;
  error: string | null;
}

export interface VaultPresetEntry {
  id: string;
  name: string;
  description: string;
  skills: string[];
  plugins: string[];
  rules: string[];
  hooks: string[];
  projects: string[];
  updatedAt: number;
}

export interface ProfileSummary {
  id: string;
  label: string;
  isolationMode: string;
  geminiDir: string;
  projectCount: number;
  override: boolean;
  lastSyncAt: number;
}

export interface SharedVaultCounts {
  skills: number;
  rules: number;
  plugins: number;
  hooks: number;
}

export interface ProfilesOverview {
  sharedVaultDir: string;
  runningProcesses: RunningProcess[];
  profiles: ProfileSummary[];
  presets: VaultPresetEntry[];
  sharedCounts: SharedVaultCounts;
}

export interface BundleExportOptions {
  includeSkills: boolean;
  includeRules: boolean;
  includePlugins: boolean;
  includeHooks: boolean;
  includeProjects: boolean;
  includeMcp: boolean;
  includeTheme: boolean;
  sourceProfileId?: string | null;
}

export interface BundleManifestFileEntry {
  path: string;
  sha256: string;
  bytes: number;
  category: string;
}

export interface BundleProjectWarning {
  manifestPath: string;
  projectId: string;
  name: string;
  originalPath: string;
  missingLocally: boolean;
  hasUserprofilePath: boolean;
}

export interface BundleInspectReport {
  sourcePath: string;
  schema: string;
  createdAt: string;
  appVersion: string;
  sha256Verified: boolean;
  sha256Errors: string[];
  fileCount: number;
  hasTheme: boolean;
  presets: VaultPresetEntry[];
  conflicts: string[];
  mcpSecretPlaceholders: number;
  hardcodedUserPaths: string[];
  projectTemplates: BundleProjectWarning[];
  files: BundleManifestFileEntry[];
}

export interface BundleImportOptions {
  sourcePath: string;
  target: string;
  conflictStrategy: "skip" | "overwrite" | "copy";
  importTheme: boolean;
  preserveExistingMcpSecrets: boolean;
  projectRebinds: Record<string, string>;
}

export interface BundleImportResult {
  importedFiles: number;
  skippedFiles: number;
  overwrittenFiles: number;
  renamedCopies: number;
  skippedUnboundProjects: string[];
  mcpPlaceholdersWarning: boolean;
  themeImported: boolean;
}

export interface SyncOfflineResult {
  syncedProfiles: string[];
  skippedOverrideProfiles: string[];
}
