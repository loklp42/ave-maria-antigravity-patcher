"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const { spawn, execFile, execFileSync } = require("child_process");
const { getAppDataRoot, getSharedAppDir, sanitizeId, getSystemDriveRoot, getAccountsDataRoot } = require("../core/paths");
const { atomicWriteJsonSync } = require("../core/storage");
const { PROXY_WININET_OVERRIDE, mergeNoProxyList, buildProxyEnv } = require("../core/netSecurity");
const bootstrap = require("../core/bootstrap");

let electronApp = null;
try { electronApp = require("electron").app || null; } catch {}

const MAX_WIN_USERNAME_LEN = 20;
const USERS_GROUP_CACHE_TTL_MS = 30000;
const USERS_GROUP_FAIL_BACKOFF_MS = 15000;
let _usersGroupCache = { ts: 0, failedTs: 0, members: null };
let _usersGroupRefreshPromise = null;
let _defaultProxyResolver = null;

function setDefaultProxyResolver(fn) {
    _defaultProxyResolver = typeof fn === "function" ? fn : null;
}

function resolveDefaultLaunchProxy(accountId) {
    if (_defaultProxyResolver) {
        try { return _defaultProxyResolver(accountId); } catch {}
    }
    const pf = bootstrap.getService("proxyForwarding");
    if (pf) {
        return pf.getExternalProxySync?.() || null;
    }
    return null;
}

/**
 * Plans WinINET proxy sync for the isolated user's own HKCU (applied by the runner under that user).
 * A marker file remembers that we enabled it, so we disable it again once no proxy is active.
 */
function planIsolatedProxyRegistry(markerPath, proxy) {
    if (proxy && proxy.hostPort && (proxy.protocol === "http" || proxy.protocol === "https" || !proxy.protocol)) {
        try { fs.writeFileSync(markerPath, proxy.hostPort, "utf8"); } catch {}
        return { enable: true, server: proxy.hostPort, override: PROXY_WININET_OVERRIDE };
    }
    try {
        if (markerPath && fs.existsSync(markerPath)) {
            fs.unlinkSync(markerPath);
            return { enable: false };
        }
    } catch {}
    return null;
}

function getScriptsDir() {
    return path.join(getSharedAppDir(), "agy-scripts");
}

function getCredsDir() {
    return path.join(getSharedAppDir(), "agy_winuser_creds");
}

function getCredFilePath(accountId) {
    return path.join(getCredsDir(), `${sanitizeId(accountId)}.dpapi`);
}

function getIsolatedAccountRoot(accountId) {
    return path.join(getAccountsDataRoot(), sanitizeId(accountId));
}

function getIsolatedGeminiDir(accountId) {
    return path.join(getIsolatedAccountRoot(accountId), ".gemini");
}

function getIsolatedTempDir(accountId) {
    return path.join(getIsolatedAccountRoot(accountId), "tmp");
}

function getSharedVaultDir() {
    const envOverride = String(process.env.AGY_SHARED_VAULT_DIR || "").trim();
    if (envOverride && path.isAbsolute(envOverride)) {
        return path.resolve(envOverride);
    }
    if (process.platform === "win32") {
        return path.join(getAccountsDataRoot(), "shared");
    }
    return path.join(os.homedir(), ".gemini-shared");
}

function ensureSharedVaultLayout(vaultDir = getSharedVaultDir()) {
    const root = path.resolve(vaultDir);
    for (const sub of ["", "skills", "plugins", "rules", "hooks", "projects", "presets"]) {
        const dir = sub ? path.join(root, sub) : root;
        try { fs.mkdirSync(dir, { recursive: true, mode: 0o755 }); } catch {}
    }
    return root;
}

const CYR_MAP = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e", "ж": "zh",
    "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o",
    "п": "p", "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "kh", "ц": "ts",
    "ч": "ch", "ш": "sh", "щ": "sch", "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
};

function transliterateWinSlug(raw) {
    const s = String(raw || "").trim().toLowerCase();
    if (!s) return "";
    let out = "";
    for (const ch of s) {
        if (Object.prototype.hasOwnProperty.call(CYR_MAP, ch)) out += CYR_MAP[ch];
        else if (/[a-z0-9]/.test(ch)) out += ch;
        else if (/[\s._-]/.test(ch)) out += "_";
    }
    return out.replace(/_+/g, "_").replace(/^_+|_+$/g, "").slice(0, 13);
}

function buildWinUsername(accountId, label = "") {
    const clean = sanitizeId(accountId).replace(/[^a-z0-9]/g, "");
    const hash = crypto.createHash("sha1").update(clean).digest("hex").slice(0, 8);
    const slug = transliterateWinSlug(label);
    const name = slug.length >= 2 ? `AgyAcc_${slug}` : `AgyAcc_${hash}`;
    return name.slice(0, MAX_WIN_USERNAME_LEN);
}

function generateStrongPassword() {
    // Guarantees uppercase, lowercase, digits, and safe symbols (no quotes/dollar/backtick)
    const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
    const lower = "abcdefghijkmnopqrstuvwxyz";
    const digits = "23456789";
    const syms = "!@#%^&*-_+=";
    const all = upper + lower + digits + syms;
    const bytes = crypto.randomBytes(32);
    const chars = [
        upper[bytes[0] % upper.length],
        lower[bytes[1] % lower.length],
        digits[bytes[2] % digits.length],
        syms[bytes[3] % syms.length],
    ];
    for (let i = 4; i < 28; i++) {
        chars.push(all[bytes[i] % all.length]);
    }
    return chars.join("");
}

function getAntigravityInstallDir() {
    try {
        if (electronApp?.isPackaged && process.resourcesPath) {
            return path.dirname(process.resourcesPath);
        }
    } catch {}
    return path.resolve(__dirname, "..");
}

function getAdminScriptPath() {
    return path.join(getScriptsDir(), "agy-winuser-admin.ps1");
}

function getRunnerScriptPath() {
    return path.join(getScriptsDir(), "agy-ls-runner.ps1");
}

function buildAdminScriptContent() {
    return String.raw`param(
    [Parameter(Mandatory=$true)][ValidateSet("provision","remove","rename")][string]$Action,
    [string]$SpecPath = "",
    [string]$SpecJson = "",
    [Parameter(Mandatory=$true)][string]$ResultPath
)
$ErrorActionPreference = "Stop"

function Write-Result($obj) {
    try {
        $json = $obj | ConvertTo-Json -Depth 6 -Compress
        [System.IO.File]::WriteAllText($ResultPath, $json, [System.Text.Encoding]::UTF8)
    } catch {}
}

function Grant-TraverseParents([string]$TargetPath, [string]$AccountName) {
    try {
        $cur = Split-Path -Path $TargetPath -Parent
        $parents = @()
        while ($cur -and $cur.Length -gt 3) {
            $parents += $cur
            $next = Split-Path -Path $cur -Parent
            if ($next -eq $cur) { break }
            $cur = $next
        }
        foreach ($p in $parents) {
            & icacls.exe $p /grant ($AccountName + ":(NP)(X)") /C /Q | Out-Null
        }
    } catch {}
}

function Get-GroupMemberSidsFallback([string]$GroupSid) {
    $sids = @()
    try {
        $groupName = (New-Object System.Security.Principal.SecurityIdentifier($GroupSid)).Translate([System.Security.Principal.NTAccount]).Value.Split('\')[-1]
        $grp = [ADSI]("WinNT://$env:COMPUTERNAME/$groupName,group")
        foreach ($m in @($grp.Invoke("Members"))) {
            try {
                $rawSid = [byte[]]$m.GetType().InvokeMember("objectSid", "GetProperty", $null, $m, $null)
                if ($rawSid -and $rawSid.Length -gt 0) {
                    $sids += (New-Object System.Security.Principal.SecurityIdentifier($rawSid, 0)).Value
                }
            } catch {}
        }
    } catch {}
    return $sids
}

function Test-LocalGroupMembershipBySid([string]$GroupSid, [string]$UserSid) {
    try {
        $members = @(Get-LocalGroupMember -SID $GroupSid -ErrorAction Stop)
        if ($members | Where-Object { $_.SID -and $_.SID.Value -eq $UserSid }) {
            return $true
        }
    } catch {
        $fallbackSids = Get-GroupMemberSidsFallback -GroupSid $GroupSid
        if ($fallbackSids -contains $UserSid) {
            return $true
        }
    }
    return $false
}

function Ensure-LocalGroupMember([string]$GroupSid, [string]$GroupLabel, $UserObj) {
    if (-not (Test-LocalGroupMembershipBySid -GroupSid $GroupSid -UserSid $UserObj.SID.Value)) {
        try {
            Add-LocalGroupMember -SID $GroupSid -Member $UserObj.Name -ErrorAction Stop
        } catch {
            if (-not (Test-LocalGroupMembershipBySid -GroupSid $GroupSid -UserSid $UserObj.SID.Value)) {
                throw
            }
        }
    }
    if (-not (Test-LocalGroupMembershipBySid -GroupSid $GroupSid -UserSid $UserObj.SID.Value)) {
        throw "Dedicated account is missing from the local $GroupLabel group: $($UserObj.Name)"
    }
}

try {
    $rawSpec = if ($SpecJson) { $SpecJson } else { Get-Content -Path $SpecPath -Raw -Encoding UTF8 }
    $spec = $rawSpec | ConvertFrom-Json
    $winUser = [string]$spec.winUser
    if ($winUser -notmatch '^AgyAcc_[a-zA-Z0-9_]{2,13}$') {
        throw "Invalid Windows username: $winUser"
    }

    $defaultDataRoot = if ($env:PROGRAMDATA) { Join-Path $env:PROGRAMDATA "AntigravityAccounts" } elseif ($env:SystemDrive) { Join-Path $env:SystemDrive "ProgramData\AntigravityAccounts" } else { "C:\ProgramData\AntigravityAccounts" }
    $requestedDataRoot = if ($spec.dataRoot) { [string]$spec.dataRoot } else { $defaultDataRoot }
    $canonDataRoot = [System.IO.Path]::GetFullPath($requestedDataRoot).TrimEnd('\')
    if ([System.IO.Path]::GetFileName($canonDataRoot) -ne "AntigravityAccounts") {
        throw "Unsafe dataRoot: $canonDataRoot"
    }

    if ($Action -eq "provision") {
        $password = [string]$spec.password
        $primaryUser = [string]$spec.primaryUser
        $installDir = [string]$spec.installDir
        $accountRoot = [string]$spec.accountRoot
        $geminiDir = [string]$spec.geminiDir
        $tempDir = [string]$spec.tempDir
        $sharedBinDir = [string]$spec.sharedBinDir
        $sharedVaultDir = [string]$spec.sharedVaultDir
        $nodeExecPath = [string]$spec.nodeExecPath

        $canonRoot = [System.IO.Path]::GetFullPath($accountRoot).TrimEnd('\')
        $canonRootParent = [System.IO.Path]::GetFullPath((Split-Path -Path $canonRoot -Parent)).TrimEnd('\')
        $canonRootLeaf = [System.IO.Path]::GetFileName($canonRoot)
        if (-not $canonRootParent.Equals($canonDataRoot, [System.StringComparison]::OrdinalIgnoreCase) -or $canonRootLeaf -notmatch '^[a-z0-9_-]+$') {
            throw "Unsafe accountRoot: $canonRoot"
        }
        $canonGemini = [System.IO.Path]::GetFullPath($geminiDir)
        $canonTemp = [System.IO.Path]::GetFullPath($tempDir)
        if (-not $canonGemini.StartsWith($canonRoot + "\", [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Unsafe geminiDir: $canonGemini"
        }
        if (-not $canonTemp.StartsWith($canonRoot + "\", [System.StringComparison]::OrdinalIgnoreCase)) {
            throw "Unsafe tempDir: $canonTemp"
        }
        $canonSharedBin = ""
        if ($sharedBinDir) {
            $canonSharedBin = [System.IO.Path]::GetFullPath($sharedBinDir).TrimEnd('\')
            $expectedSharedBin = [System.IO.Path]::GetFullPath((Join-Path $canonDataRoot "bin")).TrimEnd('\')
            if (-not $canonSharedBin.Equals($expectedSharedBin, [System.StringComparison]::OrdinalIgnoreCase)) {
                throw "Unsafe sharedBinDir: $canonSharedBin"
            }
        }
        $canonSharedVault = ""
        if ($sharedVaultDir) {
            $canonSharedVault = [System.IO.Path]::GetFullPath($sharedVaultDir).TrimEnd('\')
            $expectedSharedVault = [System.IO.Path]::GetFullPath((Join-Path $canonDataRoot "shared")).TrimEnd('\')
            if (-not $canonSharedVault.Equals($expectedSharedVault, [System.StringComparison]::OrdinalIgnoreCase)) {
                throw "Unsafe sharedVaultDir: $canonSharedVault"
            }
        }

        # 1. Ensure Secondary Logon service (seclogon) is available
        try {
            $svc = Get-Service -Name "seclogon" -ErrorAction SilentlyContinue
            if ($svc) {
                if ($svc.StartType -eq "Disabled") {
                    Set-Service -Name "seclogon" -StartupType Manual
                }
                if ($svc.Status -ne "Running") {
                    Start-Service -Name "seclogon" -ErrorAction SilentlyContinue
                }
            }
        } catch {}

        # 2. Create or update dedicated local Windows administrator user
        $securePwd = ConvertTo-SecureString -String $password -AsPlainText -Force
        $safeFullName = if ($spec.fullName) { [string]$spec.fullName } else { "Antigravity Account ($winUser)" }
        $existing = Get-LocalUser -Name $winUser -ErrorAction SilentlyContinue
        if (-not $existing) {
            New-LocalUser -Name $winUser -Password $securePwd -FullName $safeFullName -Description "Isolated Google Antigravity account profile" -PasswordNeverExpires -UserMayNotChangePassword | Out-Null
        } else {
            Set-LocalUser -Name $winUser -Password $securePwd -PasswordNeverExpires $true -UserMayChangePassword $false | Out-Null
            if ($spec.fullName) {
                Set-LocalUser -Name $winUser -FullName $safeFullName -ErrorAction SilentlyContinue
            }
            if (-not $existing.Enabled) {
                Enable-LocalUser -Name $winUser | Out-Null
            }
        }

        # Process.Start with alternate credentials requires a usable local logon account.
        # Ensure both Users (S-1-5-32-545) and Administrators (S-1-5-32-544) membership for new and existing accounts.
        $localUser = Get-LocalUser -Name $winUser -ErrorAction Stop
        $usersGroupSid = "S-1-5-32-545"
        $adminsGroupSid = "S-1-5-32-544"
        Ensure-LocalGroupMember -GroupSid $usersGroupSid -GroupLabel "Users" -UserObj $localUser
        Ensure-LocalGroupMember -GroupSid $adminsGroupSid -GroupLabel "Administrators" -UserObj $localUser

        # 3. Hide account from Windows sign-in screen
        $regPath = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList"
        if (-not (Test-Path $regPath)) {
            New-Item -Path $regPath -Force | Out-Null
        }
        New-ItemProperty -Path $regPath -Name $winUser -Value 0 -PropertyType DWord -Force | Out-Null

        # 4. Prepare isolated account directories with strict ACLs (no inherited Users write rights)
        foreach ($d in @($canonDataRoot, $canonRoot, $canonGemini, $canonTemp, $canonSharedBin, $canonSharedVault)) {
            if ($d -and -not (Test-Path -LiteralPath $d)) {
                New-Item -ItemType Directory -Path $d -Force | Out-Null
            }
        }
        if ($canonSharedBin -and $nodeExecPath -and (Test-Path -LiteralPath $nodeExecPath)) {
            $wrapperPath = Join-Path $canonSharedBin "agy-node.cmd"
            $escapedNodeExec = $nodeExecPath.Replace("%", "%%")
            $wrapperLines = @("@echo off", "chcp 65001 >nul", 'set "ELECTRON_RUN_AS_NODE=1"', ('"' + $escapedNodeExec + '" %*'))
            $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
            $nl = [Environment]::NewLine
            [System.IO.File]::WriteAllText($wrapperPath, ($wrapperLines -join $nl) + $nl, $utf8NoBom)
        }
        function Invoke-IcaclsChecked([string[]]$IcaclsArgs) {
            & icacls.exe @IcaclsArgs | Out-Null
            if ($LASTEXITCODE -ne 0) {
                throw ("icacls.exe failed (exit " + $LASTEXITCODE + "): " + ($IcaclsArgs -join " "))
            }
        }
        Invoke-IcaclsChecked @($canonDataRoot, "/inheritance:r", "/grant", "SYSTEM:(OI)(CI)F", "/grant", "*S-1-5-32-544:(OI)(CI)F", "/grant", "*S-1-5-32-545:(NP)(RX)", "/C", "/Q")
        Invoke-IcaclsChecked @($canonRoot, "/inheritance:r", "/grant", "SYSTEM:(OI)(CI)F", "/grant", "*S-1-5-32-544:(OI)(CI)F", "/grant", ($winUser + ":(OI)(CI)F"), "/C", "/Q")
        if ($primaryUser) {
            Invoke-IcaclsChecked @($canonRoot, "/grant", ($primaryUser + ":(OI)(CI)F"), "/C", "/Q")
        }
        if ($canonSharedBin) {
            Invoke-IcaclsChecked @($canonSharedBin, "/inheritance:r", "/grant", "SYSTEM:(OI)(CI)F", "/grant", "*S-1-5-32-544:(OI)(CI)F", "/grant", "*S-1-5-32-545:(OI)(CI)RX", "/C", "/Q")
        }
        if ($canonSharedVault) {
            Invoke-IcaclsChecked @($canonSharedVault, "/inheritance:r", "/grant", "SYSTEM:(OI)(CI)F", "/grant", "*S-1-5-32-544:(OI)(CI)F", "/grant", "*S-1-5-32-545:(OI)(CI)RX", "/C", "/Q")
            if ($primaryUser) {
                Invoke-IcaclsChecked @($canonSharedVault, "/grant", ($primaryUser + ":(OI)(CI)F"), "/C", "/Q")
            }
        }

        # 5. Grant minimal read/execute access to Antigravity binaries without exposing primary user's home folder
        if ($installDir -and (Test-Path -LiteralPath $installDir)) {
            $canonInstall = [System.IO.Path]::GetFullPath($installDir)
            Grant-TraverseParents -TargetPath $canonInstall -AccountName $winUser
            Invoke-IcaclsChecked @($canonInstall, "/grant", ($winUser + ":(OI)(CI)RX"), "/C", "/Q")
        }

        Write-Result @{ ok = $true; action = "provision"; winUser = $winUser }
        exit 0
    }

    if ($Action -eq "remove") {
        $accountRoot = [string]$spec.accountRoot
        $installDir = [string]$spec.installDir
        $sharedBinDir = [string]$spec.sharedBinDir
        $regPath = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList"
        if (Test-Path $regPath) {
            Remove-ItemProperty -Path $regPath -Name $winUser -ErrorAction SilentlyContinue
        }
        # Remove NTFS ACEs BEFORE Remove-LocalUser so no orphaned SIDs remain in ACLs
        foreach ($aclPath in @($canonDataRoot, $sharedBinDir, $installDir, $accountRoot)) {
            if ($aclPath -and (Test-Path -LiteralPath $aclPath)) {
                & icacls.exe $aclPath /remove $winUser /C /Q | Out-Null
            }
        }
        $existing = Get-LocalUser -Name $winUser -ErrorAction SilentlyContinue
        if ($existing) {
            Remove-LocalUser -Name $winUser -ErrorAction SilentlyContinue
        }
        # Clean up Windows profile directory if created
        try {
            $prof = Get-CimInstance -ClassName Win32_UserProfile -ErrorAction SilentlyContinue | Where-Object { $_.LocalPath -and ($_.LocalPath -match ("\\" + [regex]::Escape($winUser) + "$")) }
            if ($prof) { Remove-CimInstance -InputObject $prof -ErrorAction SilentlyContinue }
        } catch {}
        if ($accountRoot) {
            $canonDel = [System.IO.Path]::GetFullPath($accountRoot).TrimEnd('\')
            $canonDelParent = [System.IO.Path]::GetFullPath((Split-Path -Path $canonDel -Parent)).TrimEnd('\')
            $canonDelLeaf = [System.IO.Path]::GetFileName($canonDel)
            if ($canonDelParent.Equals($canonDataRoot, [System.StringComparison]::OrdinalIgnoreCase) -and $canonDelLeaf -match '^[a-z0-9_-]+$' -and (Test-Path -LiteralPath $canonDel)) {
                $item = Get-Item -LiteralPath $canonDel -Force
                if (-not ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
                    Remove-Item -LiteralPath $canonDel -Recurse -Force -ErrorAction SilentlyContinue
                }
            }
        }
        Write-Result @{ ok = $true; action = "remove"; winUser = $winUser }
        exit 0
    }

    if ($Action -eq "rename") {
        $newWinUser = [string]$spec.newWinUser
        if ($newWinUser -notmatch '^AgyAcc_[a-zA-Z0-9_]{2,13}$') {
            throw "Invalid target Windows username: $newWinUser"
        }
        $existingOld = Get-LocalUser -Name $winUser -ErrorAction SilentlyContinue
        if (-not $existingOld) {
            throw "Source Windows user not found: $winUser"
        }
        if ($winUser -ne $newWinUser) {
            $conflict = Get-LocalUser -Name $newWinUser -ErrorAction SilentlyContinue
            if ($conflict) {
                throw "Target Windows username already exists: $newWinUser"
            }
            Rename-LocalUser -Name $winUser -NewName $newWinUser -ErrorAction Stop
            $regPath = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList"
            if (Test-Path $regPath) {
                Remove-ItemProperty -Path $regPath -Name $winUser -ErrorAction SilentlyContinue
                New-ItemProperty -Path $regPath -Name $newWinUser -Value 0 -PropertyType DWord -Force | Out-Null
            }
        }
        if ($spec.fullName) {
            Set-LocalUser -Name $newWinUser -FullName ([string]$spec.fullName) -ErrorAction SilentlyContinue
        }
        Write-Result @{ ok = $true; action = "rename"; winUser = $newWinUser }
        exit 0
    }
} catch {
    Write-Result @{ ok = $false; error = $_.Exception.Message }
    exit 1
}
`;
}

function buildRunnerScriptContent() {
    return String.raw`$ErrorActionPreference = "Stop"

$specB64 = $env:AGY_LS_LAUNCH_SPEC_B64
if (-not $specB64) {
    [Console]::Error.WriteLine("[AgyRunner] Missing AGY_LS_LAUNCH_SPEC_B64")
    exit 2
}
$specJson = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String($specB64))
$spec = $specJson | ConvertFrom-Json

$credPath = [string]$spec.credPath
$winUser = [string]$spec.winUser
$binaryPath = [string]$spec.binaryPath
$workingDir = [string]$spec.workingDir
$tempDir = [string]$spec.tempDir
$parentPid = [int]$spec.parentPid
$stdinPayload = [string]$spec.stdinPayload

if (-not (Test-Path $credPath)) {
    [Console]::Error.WriteLine("[AgyRunner] Missing DPAPI credential file: $credPath")
    exit 3
}

$encrypted = (Get-Content -Path $credPath -Raw -Encoding UTF8).Trim()
$securePwd = ConvertTo-SecureString -String $encrypted

# Load precompiled native Job Object helper if cached on disk (avoids ~1-2s csc.exe compile per launch)
$jobHelperReady = $false
$jobHelperSource = @"
using System;
using System.Runtime.InteropServices;

public static class AgyJobHelper {
    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_BASIC_LIMIT_INFORMATION {
        public long PerProcessUserTimeLimit;
        public long PerJobUserTimeLimit;
        public uint LimitFlags;
        public UIntPtr MinimumWorkingSetSize;
        public UIntPtr MaximumWorkingSetSize;
        public uint ActiveProcessLimit;
        public UIntPtr Affinity;
        public uint PriorityClass;
        public uint SchedulingClass;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct IO_COUNTERS {
        public ulong ReadOperationCount;
        public ulong WriteOperationCount;
        public ulong OtherOperationCount;
        public ulong ReadTransferCount;
        public ulong WriteTransferCount;
        public ulong OtherTransferCount;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION {
        public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
        public IO_COUNTERS IoInfo;
        public UIntPtr ProcessMemoryLimit;
        public UIntPtr JobMemoryLimit;
        public UIntPtr PeakProcessMemoryUsed;
        public UIntPtr PeakJobMemoryUsed;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern IntPtr CreateJobObject(IntPtr lpJobAttributes, string lpName);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool SetInformationJobObject(IntPtr hJob, int infoClass, IntPtr lpInfo, uint cbInfo);

    [DllImport("kernel32.dll", SetLastError = true)]
    static extern bool AssignProcessToJobObject(IntPtr hJob, IntPtr hProcess);

    [DllImport("kernel32.dll", SetLastError = true)]
    public static extern bool CloseHandle(IntPtr hObject);

    public static IntPtr CreateKillOnCloseJob(IntPtr processHandle) {
        IntPtr job = CreateJobObject(IntPtr.Zero, null);
        if (job == IntPtr.Zero) return IntPtr.Zero;
        try {
            var info = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            info.BasicLimitInformation.LimitFlags = 0x2000; // JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
            int size = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr ptr = Marshal.AllocHGlobal(size);
            try {
                Marshal.StructureToPtr(info, ptr, false);
                if (!SetInformationJobObject(job, 9, ptr, (uint)size)) {
                    CloseHandle(job);
                    return IntPtr.Zero;
                }
            } finally {
                Marshal.FreeHGlobal(ptr);
            }
            if (!AssignProcessToJobObject(job, processHandle)) {
                CloseHandle(job);
                return IntPtr.Zero;
            }
            return job;
        } catch {
            CloseHandle(job);
            return IntPtr.Zero;
        }
    }
}
"@
try {
    $runnerDir = Split-Path -Parent $MyInvocation.MyCommand.Path
    $jobDllPath = if ($runnerDir) { Join-Path $runnerDir "AgyJobHelper.v1.dll" } else { "" }
    if ($jobDllPath -and (Test-Path -LiteralPath $jobDllPath)) {
        try {
            Add-Type -Path $jobDllPath -ErrorAction Stop
            $jobHelperReady = $true
        } catch {
            $jobHelperReady = $false
        }
    }
    if (-not $jobHelperReady) {
        if ($jobDllPath) {
            try {
                $tmpDllPath = Join-Path $runnerDir ("AgyJobHelper.v1." + $PID + ".tmp.dll")
                Add-Type -TypeDefinition $jobHelperSource -OutputAssembly $tmpDllPath -ErrorAction Stop
                if (Test-Path -LiteralPath $tmpDllPath) {
                    if (-not (Test-Path -LiteralPath $jobDllPath)) {
                        Move-Item -LiteralPath $tmpDllPath -Destination $jobDllPath -Force -ErrorAction SilentlyContinue
                    } else {
                        Remove-Item -LiteralPath $tmpDllPath -Force -ErrorAction SilentlyContinue
                    }
                }
                if (Test-Path -LiteralPath $jobDllPath) {
                    Add-Type -Path $jobDllPath -ErrorAction Stop
                    $jobHelperReady = $true
                }
            } catch {}
        }
        if (-not $jobHelperReady) {
            Add-Type -TypeDefinition $jobHelperSource -ErrorAction Stop
            $jobHelperReady = $true
        }
    }
} catch {
    [Console]::Error.WriteLine("[AgyRunner] Warning: AgyJobHelper compilation failed, relying on parent watchdog: " + $_.Exception.Message)
}

$expectedParentStartTicks = $null
if ($parentPid -gt 0) {
    try {
        $pInit = [System.Diagnostics.Process]::GetProcessById($parentPid)
        if ($pInit -and -not $pInit.HasExited) {
            $expectedParentStartTicks = $pInit.StartTime.ToUniversalTime().Ticks
        } else {
            [Console]::Error.WriteLine("[AgyRunner] Parent PID $parentPid already exited before LS launch")
            exit 5
        }
    } catch {
        [Console]::Error.WriteLine("[AgyRunner] Parent PID $parentPid no longer exists before LS launch")
        exit 5
    }
}

function Escape-WinArg([string]$a) {
    if ($null -eq $a -or $a.Length -eq 0) { return '""' }
    if ($a -notmatch '[\s"]') { return $a }
    $escaped = $a -replace '(\\*)"', '$1$1\"'
    $escaped = $escaped -replace '(\\+)$', '$1$1'
    return '"' + $escaped + '"'
}

# Sync WinINET proxy (Antigravity Unlocker 2) into the isolated user's own HKCU hive ONLY when state changes.
# Runs reg.exe AS the isolated user (LOGON_WITH_PROFILE loads its hive), so no admin rights are needed.
function Sync-IsolatedProxyRegistry($regSpec) {
    if ($null -eq $regSpec) { return $false }
    $sigText = if ($regSpec.enable) {
        "1|" + [string]$regSpec.server + "|" + [string]$regSpec.override
    } else {
        "0||"
    }
    $sigPath = if ($tempDir) { Join-Path $tempDir ".agy_proxy_sync.sig" } else { "" }
    if ($sigPath -and (Test-Path -LiteralPath $sigPath)) {
        try {
            $prevSig = [System.IO.File]::ReadAllText($sigPath, [System.Text.Encoding]::UTF8).Trim()
            if ($prevSig -eq $sigText) { return $false }
        } catch {}
    }
    $key = "HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings"
    if ($regSpec.enable) {
        $server = [string]$regSpec.server
        $override = [string]$regSpec.override
        if ($server -notmatch '^(?:\[[0-9A-Fa-f:]+\]|[A-Za-z0-9.-]+):\d{1,5}$') { return $false }
        if ($override -notmatch '^[A-Za-z0-9.;:<>\[\]*-]+$') { return $false }
        $cmd = 'reg add "' + $key + '" /v ProxyEnable /t REG_DWORD /d 1 /f >nul && reg add "' + $key + '" /v ProxyServer /t REG_SZ /d "' + $server + '" /f >nul && reg add "' + $key + '" /v ProxyOverride /t REG_SZ /d "' + $override + '" /f >nul'
    } else {
        $cmd = 'reg add "' + $key + '" /v ProxyEnable /t REG_DWORD /d 0 /f >nul'
    }
    $wrote = $false
    try {
        $rp = New-Object System.Diagnostics.ProcessStartInfo
        $rp.FileName = Join-Path $env:SystemRoot "System32\cmd.exe"
        $rp.Arguments = '/d /s /c "' + $cmd + '"'
        $rp.WorkingDirectory = $workingDir
        $rp.UserName = $winUser
        $rp.Domain = $env:COMPUTERNAME
        $rp.Password = $securePwd
        $rp.LoadUserProfile = $true
        $rp.UseShellExecute = $false
        $rp.CreateNoWindow = $true
        $rProc = [System.Diagnostics.Process]::Start($rp)
        if ($rProc) {
            if (-not $rProc.WaitForExit(15000)) { try { $rProc.Kill() } catch {} }
            elseif ($rProc.ExitCode -eq 0) {
                $wrote = $true
                if ($sigPath) {
                    try { [System.IO.File]::WriteAllText($sigPath, $sigText, [System.Text.Encoding]::UTF8) } catch {}
                }
            }
            $rProc.Dispose()
        }
    } catch {
        [Console]::Error.WriteLine("[AgyRunner] Proxy registry sync failed: " + $_.Exception.Message)
    }
    return $wrote
}

$proxyRegSynced = Sync-IsolatedProxyRegistry $spec.proxyRegistry
if ($proxyRegSynced) { if ($null -ne $spec.proxyRegistry) { Start-Sleep -Milliseconds 120 } }

$argLine = (@($spec.args) | ForEach-Object { Escape-WinArg ([string]$_) }) -join ' '

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $binaryPath
$psi.Arguments = $argLine
$psi.WorkingDirectory = $workingDir
$psi.UserName = $winUser
$psi.Domain = $env:COMPUTERNAME
$psi.Password = $securePwd
$psi.LoadUserProfile = $true
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$psi.RedirectStandardInput = $true
$psi.RedirectStandardOutput = $true
$psi.RedirectStandardError = $true

# Clear inherited primary-user environment completely and keep only minimal OS variables
$keepSys = @("SYSTEMROOT","WINDIR","COMSPEC","PATHEXT","OS","PROCESSOR_ARCHITECTURE","NUMBER_OF_PROCESSORS","SYSTEMDRIVE","PROGRAMDATA","PROGRAMFILES","PROGRAMFILES(X86)","COMMONPROGRAMFILES","ALLUSERSPROFILE","PUBLIC","COMPUTERNAME")
$savedSys = @{}
foreach ($k in $keepSys) {
    if ($psi.EnvironmentVariables.ContainsKey($k)) { $savedSys[$k] = $psi.EnvironmentVariables[$k] }
}
$psi.EnvironmentVariables.Clear()
foreach ($k in $savedSys.Keys) { $psi.EnvironmentVariables[$k] = $savedSys[$k] }

$sysDrive = if ($savedSys.ContainsKey("SYSTEMDRIVE")) { $savedSys["SYSTEMDRIVE"] } else { "C:" }
$userProf = ""
try {
    $lu = Get-LocalUser -Name $winUser -ErrorAction SilentlyContinue
    if ($lu -and $lu.SID) {
        $profKey = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList\$($lu.SID.Value)"
        if (Test-Path -LiteralPath $profKey) {
            $userProf = [string](Get-ItemPropertyValue -Path $profKey -Name "ProfileImagePath" -ErrorAction SilentlyContinue)
        }
    }
} catch {}
if (-not $userProf) {
    $profilesBase = ""
    try {
        $plKey = "HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\ProfileList"
        if (Test-Path -LiteralPath $plKey) {
            $profilesBase = [string](Get-ItemPropertyValue -Path $plKey -Name "ProfilesDirectory" -ErrorAction SilentlyContinue)
        }
    } catch {}
    if (-not $profilesBase -and $savedSys.ContainsKey("PUBLIC")) {
        $profilesBase = Split-Path -Path $savedSys["PUBLIC"] -Parent
    }
    if (-not $profilesBase) {
        $profilesBase = Join-Path $sysDrive "Users"
    }
    $userProf = Join-Path $profilesBase $winUser
}
$homePathRel = if ($userProf.StartsWith($sysDrive, [System.StringComparison]::OrdinalIgnoreCase)) {
    $userProf.Substring($sysDrive.Length)
} else {
    "\Users\$winUser"
}
$psi.EnvironmentVariables["USERNAME"] = $winUser
$psi.EnvironmentVariables["USERPROFILE"] = $userProf
$psi.EnvironmentVariables["HOME"] = $userProf
$psi.EnvironmentVariables["HOMEDRIVE"] = $sysDrive
$psi.EnvironmentVariables["HOMEPATH"] = $homePathRel
$psi.EnvironmentVariables["APPDATA"] = Join-Path $userProf "AppData\Roaming"
$psi.EnvironmentVariables["LOCALAPPDATA"] = Join-Path $userProf "AppData\Local"
if ($tempDir) {
    $psi.EnvironmentVariables["TEMP"] = $tempDir
    $psi.EnvironmentVariables["TMP"] = $tempDir
}

if ($spec.env) {
    foreach ($prop in $spec.env.PSObject.Properties) {
        if ($null -eq $prop.Value) {
            $psi.EnvironmentVariables.Remove($prop.Name)
        } else {
            $psi.EnvironmentVariables[$prop.Name] = [string]$prop.Value
        }
    }
}

$proc = New-Object System.Diagnostics.Process
$proc.StartInfo = $psi
$started = $proc.Start()
if (-not $started) {
    [Console]::Error.WriteLine("[AgyRunner] Failed to start language_server.exe for $winUser")
    exit 4
}

$jobHandle = [IntPtr]::Zero
if ($jobHelperReady) {
    try { $jobHandle = [AgyJobHelper]::CreateKillOnCloseJob($proc.Handle) } catch {}
    if ($jobHandle -eq [IntPtr]::Zero) {
        [Console]::Error.WriteLine("[AgyRunner] Warning: CreateKillOnCloseJob returned null handle; relying on watchdog cleanup")
    }
}

try {
    if ($stdinPayload -and $stdinPayload.Length -gt 0) {
        $proc.StandardInput.Write($stdinPayload)
        $proc.StandardInput.Flush()
    }
    $proc.StandardInput.Close()
} catch {}

# Relay stdout and stderr asynchronously without throttling ready lines, and watch stdin EOF/stop signal
# NOTE: Never use [Console]::In.ReadLineAsync() in PowerShell 5.1 (.NET Framework 4.x):
# [Console]::In is SyncTextReader whose ReadLineAsync() blocks synchronously until EOF/newline.
$outTask = $proc.StandardOutput.ReadLineAsync()
$errTask = $proc.StandardError.ReadLineAsync()
$inStream = $null
$inBuf = New-Object byte[] 256
$inPending = ""
$inTask = $null
try {
    $inStream = [Console]::OpenStandardInput()
    if ($null -ne $inStream) {
        $inTask = $inStream.ReadAsync($inBuf, 0, $inBuf.Length)
    }
} catch {
    $inStream = $null
    $inTask = $null
}

$outOpen = $true
$errOpen = $true

function Stop-ChildTree($childProc) {
    try {
        if (-not $childProc.HasExited) {
            & taskkill.exe /PID $childProc.Id /T /F 2>$null | Out-Null
            if (-not $childProc.HasExited) { $childProc.Kill() }
        }
    } catch {}
}

try {
    while (-not $proc.HasExited -or $outOpen -or $errOpen) {
        $drainedOut = $false
        while ($outOpen -and $outTask.IsCompleted) {
            $line = $null
            try { $line = $outTask.Result } catch {}
            if ($null -eq $line) {
                $outOpen = $false
            } else {
                [Console]::Out.WriteLine($line)
                $drainedOut = $true
                $outTask = $proc.StandardOutput.ReadLineAsync()
            }
        }
        if ($drainedOut) { [Console]::Out.Flush() }

        $drainedErr = $false
        while ($errOpen -and $errTask.IsCompleted) {
            $eline = $null
            try { $eline = $errTask.Result } catch {}
            if ($null -eq $eline) {
                $errOpen = $false
            } else {
                [Console]::Error.WriteLine($eline)
                $drainedErr = $true
                $errTask = $proc.StandardError.ReadLineAsync()
            }
        }
        if ($drainedErr) { [Console]::Error.Flush() }

        if ($null -ne $inTask -and $inTask.IsCompleted) {
            $bytesRead = 0
            try { $bytesRead = [int]$inTask.Result } catch { $bytesRead = 0 }
            if ($bytesRead -le 0) {
                Stop-ChildTree $proc
                break
            }
            try {
                $chunk = [System.Text.Encoding]::UTF8.GetString($inBuf, 0, $bytesRead)
                $inPending += $chunk
                if ($inPending.Contains("__AGY_STOP__")) {
                    Stop-ChildTree $proc
                    break
                }
                if ($inPending.Length -gt 64) {
                    $inPending = $inPending.Substring($inPending.Length - 32)
                }
            } catch {}
            try { $inTask = $inStream.ReadAsync($inBuf, 0, $inBuf.Length) } catch { $inTask = $null }
        }

        # Watch parent Electron PID (+ StartTime to defend against PID reuse) so we cleanly terminate child LS if parent disappears
        if ($parentPid -gt 0 -and -not $proc.HasExited) {
            $parentAlive = $true
            try {
                $pObj = [System.Diagnostics.Process]::GetProcessById($parentPid)
                if ($pObj.HasExited) {
                    $parentAlive = $false
                } elseif ($null -ne $expectedParentStartTicks -and $expectedParentStartTicks -gt 0) {
                    try {
                        if ($pObj.StartTime.ToUniversalTime().Ticks -ne $expectedParentStartTicks) {
                            $parentAlive = $false
                        }
                    } catch {}
                }
            } catch {
                $parentAlive = $false
            }
            if (-not $parentAlive) {
                Stop-ChildTree $proc
                break
            }
        }

        if ($proc.HasExited -and -not $outOpen -and -not $errOpen) {
            break
        }
        $waitList = New-Object System.Collections.Generic.List[System.Threading.Tasks.Task]
        if ($outOpen) { [void]$waitList.Add($outTask) }
        if ($errOpen) { [void]$waitList.Add($errTask) }
        if ($null -ne $inTask) { [void]$waitList.Add($inTask) }
        if ($waitList.Count -gt 0) {
            [void][System.Threading.Tasks.Task]::WaitAny($waitList.ToArray(), 250)
        } else {
            Start-Sleep -Milliseconds 50
        }
    }
    $exitCode = 0
    if ($proc.HasExited) { $exitCode = $proc.ExitCode }
    exit $exitCode
} finally {
    Stop-ChildTree $proc
    if ($jobHandle -ne [IntPtr]::Zero -and $jobHelperReady) {
        try { [AgyJobHelper]::CloseHandle($jobHandle) | Out-Null } catch {}
    }
    try { $proc.Dispose() } catch {}
}
`;
}

function ensureHelperScripts() {
    const dir = getScriptsDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(getCredsDir(), { recursive: true });

    const adminPath = getAdminScriptPath();
    const adminContent = buildAdminScriptContent();
    if (!fs.existsSync(adminPath) || fs.readFileSync(adminPath, "utf8") !== adminContent) {
        fs.writeFileSync(adminPath, adminContent, "utf8");
    }

    const runnerPath = getRunnerScriptPath();
    const runnerContent = buildRunnerScriptContent();
    if (!fs.existsSync(runnerPath) || fs.readFileSync(runnerPath, "utf8") !== runnerContent) {
        fs.writeFileSync(runnerPath, runnerContent, "utf8");
    }

    return { adminPath, runnerPath };
}

function buildNodeWrapperContent(execPath) {
    const escapedExec = String(execPath || "").replace(/%/g, "%%");
    return `@echo off\r\nchcp 65001 >nul\r\nset "ELECTRON_RUN_AS_NODE=1"\r\n"${escapedExec}" %*\r\n`;
}

function ensureSharedNodeWrapper() {
    const sharedBin = path.join(getAccountsDataRoot(), "bin");
    try {
        const wrapperPath = path.join(sharedBin, "agy-node.cmd");
        const content = buildNodeWrapperContent(process.execPath);
        if (fs.existsSync(wrapperPath)) {
            try {
                if (fs.readFileSync(wrapperPath, "utf8") === content) {
                    return sharedBin;
                }
            } catch {}
        }
        fs.mkdirSync(sharedBin, { recursive: true });
        fs.writeFileSync(wrapperPath, content, "utf8");
        return sharedBin;
    } catch {
        return fs.existsSync(sharedBin) ? sharedBin : "";
    }
}

function buildSanitizedChildPath(rawPath, homeDir, sharedBin = "") {
    const homeNorm = String(homeDir || "").trim().replace(/[\\/]+$/, "").toLowerCase();
    const segments = String(rawPath || "")
        .split(";")
        .map((s) => s.trim())
        .filter((seg) => {
            if (!seg) return false;
            if (!homeNorm) return true;
            const segNorm = seg.replace(/[\\/]+$/, "").toLowerCase();
            return segNorm !== homeNorm && !segNorm.startsWith(homeNorm + "\\") && !segNorm.startsWith(homeNorm + "/");
        });
    const sysPath = segments.join(";");
    return sharedBin ? (sysPath ? `${sharedBin};${sysPath}` : sharedBin) : sysPath;
}

function secureDeleteFile(filePath) {
    try {
        if (!filePath || !fs.existsSync(filePath)) return;
        try {
            const st = fs.lstatSync(filePath);
            if (st.isFile() && st.size > 0) {
                const fd = fs.openSync(filePath, "r+");
                try {
                    fs.writeSync(fd, Buffer.alloc(Math.min(st.size, 65536), 0), 0, Math.min(st.size, 65536), 0);
                    fs.fsyncSync(fd);
                } finally {
                    fs.closeSync(fd);
                }
            }
        } catch {}
        fs.unlinkSync(filePath);
    } catch {}
}

function escapePsSingleQuote(s) {
    return String(s || "").replace(/'/g, "''");
}

function buildElevatedBootstrapScript({ action, adminPath, adminSha256, specPath, specSha256, resultPath }) {
    const a = escapePsSingleQuote(action);
    const p1 = escapePsSingleQuote(adminPath);
    const h1 = escapePsSingleQuote(adminSha256);
    const p2 = escapePsSingleQuote(specPath);
    const h2 = escapePsSingleQuote(specSha256);
    const p3 = escapePsSingleQuote(resultPath);
    return `$ErrorActionPreference='Stop'
$s=[System.IO.File]::ReadAllBytes('${p1}')
$d=[System.IO.File]::ReadAllBytes('${p2}')
try{[System.IO.File]::WriteAllBytes('${p2}',(New-Object byte[] $d.Length));[System.IO.File]::Delete('${p2}')}catch{}
$sha=[System.Security.Cryptography.SHA256]::Create()
$c1=([BitConverter]::ToString($sha.ComputeHash($s))-replace'-','').ToLowerInvariant()
$c2=([BitConverter]::ToString($sha.ComputeHash($d))-replace'-','').ToLowerInvariant()
if($c1-ne'${h1}' -or $c2-ne'${h2}'){throw 'Admin script or spec integrity check failed'}
$sb=[scriptblock]::Create([System.Text.Encoding]::UTF8.GetString($s))
& $sb -Action '${a}' -SpecJson ([System.Text.Encoding]::UTF8.GetString($d)) -ResultPath '${p3}'`;
}

function runPowerShell(args, env = {}, timeoutMs = 120000) {
    return new Promise((resolve) => {
        execFile(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", ...args],
            {
                windowsHide: true,
                timeout: timeoutMs,
                env: { ...process.env, ...env },
            },
            (error, stdout, stderr) => {
                resolve({
                    ok: !error,
                    code: error ? (error.code ?? 1) : 0,
                    stdout: String(stdout || ""),
                    stderr: String(stderr || ""),
                    error: error ? String(error.message || error) : "",
                });
            }
        );
    });
}

function runPowerShellScript(scriptText, env = {}, timeoutMs = 120000) {
    const encoded = Buffer.from(String(scriptText || ""), "utf16le").toString("base64");
    return runPowerShell(["-EncodedCommand", encoded], env, timeoutMs);
}

async function saveEncryptedCredential(accountId, plainPassword) {
    fs.mkdirSync(getCredsDir(), { recursive: true });
    const credPath = getCredFilePath(accountId);
    const ps = `
$ErrorActionPreference = "Stop"
$plain = [Console]::In.ReadToEnd()
$sec = ConvertTo-SecureString -String $plain -AsPlainText -Force
$enc = ConvertFrom-SecureString -SecureString $sec
[System.IO.File]::WriteAllText($env:AGY_CRED_OUT, $enc, [System.Text.Encoding]::UTF8)
`;
    const encoded = Buffer.from(ps, "utf16le").toString("base64");
    const res = await new Promise((resolve) => {
        const proc = spawn(
            "powershell.exe",
            ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
            {
                stdio: ["pipe", "pipe", "pipe"],
                windowsHide: true,
                env: { ...process.env, AGY_CRED_OUT: credPath },
            }
        );
        let stdout = "";
        let stderr = "";
        proc.stdin?.on?.("error", () => {});
        proc.stdout?.on?.("error", () => {});
        proc.stderr?.on?.("error", () => {});
        proc.stdout.on("data", (c) => { stdout += String(c); });
        proc.stderr.on("data", (c) => { stderr += String(c); });
        proc.on("error", (err) => resolve({ ok: false, stderr: String(err?.message || err) }));
        proc.on("close", (code) => resolve({ ok: code === 0, code: code ?? 1, stdout, stderr }));
        try {
            proc.stdin.end(String(plainPassword || ""), "utf8");
        } catch {}
    });
    if (!res.ok) {
        throw new Error(`Failed to store DPAPI credential: ${res.stderr || res.error}`);
    }
    return credPath;
}

async function runElevatedAdminAction(action, spec) {
    const { adminPath } = ensureHelperScripts();
    const privateDir = getCredsDir();
    fs.mkdirSync(privateDir, { recursive: true });
    const token = `${Date.now()}_${crypto.randomBytes(8).toString("hex")}`;
    const specPath = path.join(privateDir, `agy_spec_${token}.json`);
    const resultPath = path.join(privateDir, `agy_res_${token}.json`);

    const adminBytes = fs.readFileSync(adminPath);
    const specBytes = Buffer.from(JSON.stringify(spec), "utf8");
    const adminSha256 = crypto.createHash("sha256").update(adminBytes).digest("hex");
    const specSha256 = crypto.createHash("sha256").update(specBytes).digest("hex");

    fs.writeFileSync(specPath, specBytes);
    try {
        // Run elevated via integrity-verified -EncodedCommand bootstrap (eliminates UAC TOCTOU)
        const bootstrap = buildElevatedBootstrapScript({
            action,
            adminPath,
            adminSha256,
            specPath,
            specSha256,
            resultPath,
        });
        const bootstrapB64 = Buffer.from(bootstrap, "utf16le").toString("base64");
        const launcher = `
$ErrorActionPreference = "Stop"
$argList = @(
    "-NoProfile",
    "-NonInteractive",
    "-ExecutionPolicy", "Bypass",
    "-EncodedCommand", $env:AGY_ADMIN_BOOTSTRAP_B64
)
$p = Start-Process -FilePath "powershell.exe" -ArgumentList $argList -Verb RunAs -WindowStyle Hidden -Wait -PassThru
exit $p.ExitCode
`;
        const runRes = await runPowerShellScript(launcher, {
            AGY_ADMIN_BOOTSTRAP_B64: bootstrapB64,
        });

        let parsed = null;
        if (fs.existsSync(resultPath)) {
            try {
                parsed = JSON.parse(fs.readFileSync(resultPath, "utf8").replace(/^\uFEFF/, ""));
            } catch {}
        }

        if (parsed && parsed.ok) {
            return { ok: true, ...parsed };
        }
        if (parsed && !parsed.ok) {
            return { ok: false, error: "uac_action_failed", message: parsed.error || "Elevated setup failed" };
        }
        const rawErr = (runRes.stderr || runRes.error || "").trim();
        if (/cancel|отмен/i.test(rawErr)) {
            return { ok: false, error: "uac_cancelled", message: "UAC cancelled by user" };
        }
        return { ok: false, error: "uac_failed", message: rawErr || `Elevated process exited with code ${runRes.code}` };
    } finally {
        secureDeleteFile(specPath);
        secureDeleteFile(resultPath);
    }
}

async function checkWindowsUserExists(winUser) {
    if (process.platform !== "win32" || !winUser) return false;
    const res = await runPowerShell([
        "-Command",
        `if (Get-LocalUser -Name $env:AGY_CHECK_USER -ErrorAction SilentlyContinue) { Write-Output "YES" } else { Write-Output "NO" }`,
    ], { AGY_CHECK_USER: winUser });
    return res.ok && res.stdout.trim().includes("YES");
}

function isIsolatedAccountProvisionedSync(accountId, winUser) {
    if (process.platform !== "win32") return false;
    const id = sanitizeId(accountId);
    const credPath = getCredFilePath(id);
    const geminiDir = getIsolatedGeminiDir(id);
    if (!winUser || !fs.existsSync(credPath) || !fs.existsSync(geminiDir)) return false;
    const usersGroupMembers = getAgyUsersGroupMembersSync();
    return usersGroupMembers === null || usersGroupMembers.has(String(winUser).toLowerCase());
}

function parseAgyUsersGroupMembers(output) {
    const members = [];
    for (const line of String(output || "").split(/\r?\n/)) {
        const match = line.trim().match(/(?:^|\\)(AgyAcc_[a-zA-Z0-9_]{2,13})$/);
        if (match) members.push(match[1]);
    }
    return [...new Set(members)];
}

/**
 * Builds the PowerShell snippet that outputs local accounts present in both
 * Users (S-1-5-32-545) and Administrators (S-1-5-32-544).
 */
function buildGroupMembersCheckScript() {
    return [
        "function Get-GroupNamesSafe([string]$Sid) {",
        "  try {",
        "    return @(Get-LocalGroupMember -SID $Sid -ErrorAction Stop | ForEach-Object { if ($_.Name) { $_.Name } })",
        "  } catch {",
        "    $out = @()",
        "    try {",
        "      $gName = (New-Object System.Security.Principal.SecurityIdentifier($Sid)).Translate([System.Security.Principal.NTAccount]).Value.Split('\\')[-1]",
        "      $grp = [ADSI](\"WinNT://$env:COMPUTERNAME/$gName,group\")",
        "      foreach ($m in @($grp.Invoke('Members'))) {",
        "        try {",
        "          $n = [string]$m.GetType().InvokeMember('Name', 'GetProperty', $null, $m, $null)",
        "          if ($n) { $out += $n }",
        "        } catch {}",
        "      }",
        "    } catch {}",
        "    return $out",
        "  }",
        "}",
        "$u = @(Get-GroupNamesSafe 'S-1-5-32-545')",
        "$a = @{}",
        "foreach ($n in @(Get-GroupNamesSafe 'S-1-5-32-544')) { if ($n) { $a[$n.ToLowerInvariant()] = $true } }",
        "$u | Where-Object { $_ -and $a.ContainsKey($_.ToLowerInvariant()) }",
    ].join("; ");
}

function refreshAgyUsersGroupMembersAsync() {
    if (process.platform !== "win32") return Promise.resolve(null);
    if (_usersGroupRefreshPromise) return _usersGroupRefreshPromise;
    const p = new Promise((resolve) => {
        try {
            const script = buildGroupMembersCheckScript();
            execFile("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
                windowsHide: true,
                timeout: 5000,
                encoding: "utf8",
            }, (err, stdout) => {
                if (err) {
                    _usersGroupCache = { ts: _usersGroupCache.ts, failedTs: Date.now(), members: _usersGroupCache.members };
                    resolve(_usersGroupCache.members);
                    return;
                }
                const members = new Set(parseAgyUsersGroupMembers(stdout).map((name) => name.toLowerCase()));
                _usersGroupCache = { ts: Date.now(), failedTs: 0, members };
                resolve(members);
            });
        } catch {
            _usersGroupCache = { ts: _usersGroupCache.ts, failedTs: Date.now(), members: _usersGroupCache.members };
            resolve(_usersGroupCache.members);
        }
    }).finally(() => {
        if (_usersGroupRefreshPromise === p) _usersGroupRefreshPromise = null;
    });
    _usersGroupRefreshPromise = p;
    return p;
}

/**
 * Returns cached set of AgyAcc_* accounts provisioned in both Users and Administrators,
 * refreshing asynchronously in the background without blocking the event loop.
 */
function getAgyUsersGroupMembersSync() {
    if (process.platform !== "win32") return null;
    const now = Date.now();
    if (_usersGroupCache.members && now - _usersGroupCache.ts < USERS_GROUP_CACHE_TTL_MS) {
        return _usersGroupCache.members;
    }
    if (!_usersGroupCache.failedTs || now - _usersGroupCache.failedTs >= USERS_GROUP_FAIL_BACKOFF_MS) {
        void refreshAgyUsersGroupMembersAsync();
    }
    return _usersGroupCache.members;
}

async function resolveUniqueWinUsername(accountId, label = "", excludeWinUser = "") {
    const base = buildWinUsername(accountId, label);
    if (excludeWinUser && base.toLowerCase() === String(excludeWinUser).toLowerCase()) return base;
    const exists = await checkWindowsUserExists(base).catch(() => false);
    if (!exists) return base;
    const hash = crypto.createHash("sha1").update(sanitizeId(accountId)).digest("hex").slice(0, 3);
    const suffixed = `${base.slice(0, MAX_WIN_USERNAME_LEN - 4)}_${hash}`.slice(0, MAX_WIN_USERNAME_LEN);
    return suffixed;
}

function formatWinUserFullName(label, winUser) {
    const clean = String(label || "").replace(/[\r\n\0"']/g, " ").trim().slice(0, 48);
    return clean ? `Antigravity (${clean})` : `Antigravity Account (${winUser})`;
}

async function provisionIsolatedAccount(accountId, existingWinUser = "", label = "") {
    if (process.platform !== "win32") {
        return { ok: false, error: "unsupported_platform", message: "Windows user isolation requires Windows." };
    }
    const id = sanitizeId(accountId);

    const winUser = existingWinUser || (label ? await resolveUniqueWinUsername(id, label) : buildWinUsername(id));
    const password = generateStrongPassword();
    const dataRoot = getAccountsDataRoot();
    const accountRoot = getIsolatedAccountRoot(id);
    const geminiDir = getIsolatedGeminiDir(id);
    const tempDir = getIsolatedTempDir(id);
    const sharedBinDir = path.join(dataRoot, "bin");
    const sharedVaultDir = getSharedVaultDir();
    const primaryUser = os.userInfo().username || process.env.USERNAME || "";
    const installDir = getAntigravityInstallDir();

    const adminRes = await runElevatedAdminAction("provision", {
        dataRoot,
        winUser,
        fullName: formatWinUserFullName(label, winUser),
        password,
        primaryUser,
        installDir,
        accountRoot,
        geminiDir,
        tempDir,
        sharedBinDir,
        sharedVaultDir,
        nodeExecPath: process.execPath,
    });
    if (!adminRes.ok) {
        return adminRes;
    }

    _usersGroupCache = { ts: 0, failedTs: 0, members: null };
    await saveEncryptedCredential(id, password);
    ensureSharedNodeWrapper();
    scrubClonedIdentityArtifacts(geminiDir);

    return {
        ok: true,
        winUser,
        accountRoot,
        geminiDir,
        tempDir,
    };
}

const IDENTITY_ARTIFACT_FILENAMES = ["installation_id", "installation_uuid"];
const IDENTITY_CONFIG_KEYS = new Set([
    "installation_id",
    "installationid",
    "installation_uuid",
    "installationuuid",
    "remotecontrolhostname",
    "remote_control_hostname",
    "machineid",
    "machine_id",
    "deviceid",
    "device_id",
    "telemetrymachineid",
]);

function stripIdentityKeysDeep(val, seen = new WeakSet(), removedOut = null) {
    if (val === null || typeof val !== "object") return val;
    if (seen.has(val)) return Array.isArray(val) ? [] : {};
    seen.add(val);
    if (Array.isArray(val)) {
        return val.map((item) => stripIdentityKeysDeep(item, seen, removedOut));
    }
    const out = {};
    for (const [k, v] of Object.entries(val)) {
        if (IDENTITY_CONFIG_KEYS.has(String(k).toLowerCase())) {
            if (removedOut) removedOut.push(k);
            continue;
        }
        out[k] = stripIdentityKeysDeep(v, seen, removedOut);
    }
    return out;
}

/**
 * Removes accidentally cloned profile identity files (installation_id, installation_uuid)
 * and strips identity keys (installation_id, installation_uuid, remoteControlHostname)
 * from config JSON files inside an isolated profile's .gemini directory.
 */
function scrubClonedIdentityArtifacts(geminiDir) {
    const removedFiles = [];
    const strippedKeys = [];
    if (!geminiDir || typeof geminiDir !== "string" || !fs.existsSync(geminiDir)) {
        return { ok: true, removedFiles, strippedKeys };
    }
    const root = path.resolve(geminiDir);
    const dirsToCheck = [root, path.join(root, "config")];
    for (const dir of dirsToCheck) {
        for (const fname of IDENTITY_ARTIFACT_FILENAMES) {
            const target = path.join(dir, fname);
            try {
                if (fs.existsSync(target) && !fs.lstatSync(target).isSymbolicLink()) {
                    fs.unlinkSync(target);
                    removedFiles.push(path.relative(root, target));
                }
            } catch {}
        }
    }
    const jsonCandidates = [
        path.join(root, "config", "config.json"),
        path.join(root, "config", "settings.json"),
        path.join(root, "settings.json"),
    ];
    for (const cfgFile of jsonCandidates) {
        try {
            if (!fs.existsSync(cfgFile) || fs.lstatSync(cfgFile).isSymbolicLink()) continue;
            const parsed = JSON.parse(fs.readFileSync(cfgFile, "utf8"));
            const found = [];
            const cleaned = stripIdentityKeysDeep(parsed, new WeakSet(), found);
            if (found.length > 0) {
                atomicWriteJsonSync(cfgFile, cleaned, { mode: 0o600, ensureDir: false });
                strippedKeys.push(...found);
            }
        } catch {}
    }
    return { ok: true, removedFiles, strippedKeys };
}

async function renameIsolatedWinUser(accountId, oldWinUser, newLabel = "") {
    if (process.platform !== "win32") {
        return { ok: false, error: "unsupported_platform", message: "Windows user rename requires Windows." };
    }
    const id = sanitizeId(accountId);
    const oldUser = String(oldWinUser || "").trim();
    if (!/^AgyAcc_[a-zA-Z0-9_]{2,13}$/.test(oldUser)) {
        return { ok: false, error: "invalid_win_user" };
    }
    const newWinUser = await resolveUniqueWinUsername(id, newLabel, oldUser);
    const dataRoot = getAccountsDataRoot();
    const res = await runElevatedAdminAction("rename", {
        dataRoot,
        winUser: oldUser,
        newWinUser,
        fullName: formatWinUserFullName(newLabel, newWinUser),
    });
    if (!res || !res.ok) {
        return res || { ok: false, error: "rename_failed" };
    }
    _usersGroupCache = { ts: 0, failedTs: 0, members: null };
    return { ok: true, winUser: newWinUser };
}

async function removeIsolatedAccount(accountId, winUser) {
    const id = sanitizeId(accountId);
    const credPath = getCredFilePath(id);
    if (process.platform === "win32" && winUser) {
        const dataRoot = getAccountsDataRoot();
        const res = await runElevatedAdminAction("remove", {
            dataRoot,
            winUser,
            accountRoot: getIsolatedAccountRoot(id),
            installDir: getAntigravityInstallDir(),
            sharedBinDir: path.join(dataRoot, "bin"),
        });
        if (!res || !res.ok) {
            return res || { ok: false, error: "uac_failed" };
        }
    }
    try { if (fs.existsSync(credPath)) fs.unlinkSync(credPath); } catch {}
    try {
        const marker = getProxyMarkerPath(id);
        if (fs.existsSync(marker)) fs.unlinkSync(marker);
    } catch {}
    return { ok: true };
}

function isBlockedWorkspacePath(normPath) {
    const rawInput = String(normPath || "").trim();
    if (!rawInput || /^[\\\/]{2}/.test(rawInput)) return true;

    const strippedDevice = rawInput.replace(/^[\\\/]{2}[?.][\\\/]+/, "");
    if (/^unc(?:[\\\/]|$)/i.test(strippedDevice) || /^[\\\/]{2}/.test(strippedDevice)) return true;

    const home = os.homedir();
    const appDataRoot = getAppDataRoot();
    const norm = strippedDevice.toLowerCase().replace(/\//g, "\\").replace(/[\\\/]+$/, "");
    if (!norm || norm.length <= 3) return true;

    const cleanNorm = (p) => p ? path.resolve(p).toLowerCase().replace(/\//g, "\\").replace(/[\\\/]+$/, "") : "";
    const exactBlocked = [
        home,
        path.dirname(home),
        path.join(home, "AppData"),
        process.env.USERPROFILE,
        process.env.LOCALAPPDATA,
        process.env.PROGRAMDATA,
        process.env.PUBLIC,
        process.env.ALLUSERSPROFILE,
        getSystemDriveRoot(),
    ].map(cleanNorm).filter(Boolean);

    if (exactBlocked.includes(norm)) return true;

    const subtreeBlocked = [
        process.env.WINDIR,
        process.env.PROGRAMFILES,
        process.env["ProgramFiles(x86)"],
        process.env.CommonProgramFiles,
        process.env["CommonProgramFiles(x86)"],
        getAccountsDataRoot(),
        appDataRoot,
        getSharedAppDir(),
        getCredsDir(),
        getScriptsDir(),
        path.join(home, ".gemini"),
        path.join(home, ".gemini-profiles"),
        path.join(home, ".ssh"),
        path.join(home, ".aws"),
        path.join(home, ".gnupg"),
        path.join(home, ".kube"),
        path.join(home, ".docker"),
        path.join(home, ".azure"),
        path.join(home, ".config"),
        path.join(home, "AppData", "Roaming"),
        path.join(home, "AppData", "LocalLow"),
        path.join(home, "AppData", "Local"),
        process.env.LOCALAPPDATA,
    ].map(cleanNorm).filter(Boolean);

    for (const prefix of subtreeBlocked) {
        if (norm === prefix || norm.startsWith(prefix + "\\")) {
            return true;
        }
    }

    // Also block if target is a parent directory containing sensitive roots
    for (const critical of [home, appDataRoot, process.env.WINDIR, process.env.PROGRAMFILES].map(cleanNorm).filter(Boolean)) {
        if (critical.startsWith(norm + "\\")) {
            return true;
        }
    }
    return false;
}

/**
 * Grants Modify (read/write) ACL on a user-selected workspace folder to the
 * secondary Windows account. Because the primary user owns folders inside
 * their home directory, icacls succeeds without UAC.
 */
async function grantWorkspaceAccess(winUser, folderPath) {
    if (process.platform !== "win32" || !winUser || !folderPath) {
        return { ok: true, skipped: true };
    }
    if (!/^AgyAcc_[a-zA-Z0-9_]{2,13}$/.test(String(winUser))) {
        return { ok: false, error: "invalid_win_user" };
    }
    try {
        const rawFolder = String(folderPath || "").trim();
        if (!rawFolder || /^[\\\/]{2}/.test(rawFolder)) {
            return { ok: false, error: "blocked_sensitive_root" };
        }
        const resolved = path.resolve(rawFolder);
        if (isBlockedWorkspacePath(resolved)) {
            return { ok: false, error: "blocked_sensitive_root" };
        }
        if (!fs.existsSync(resolved)) {
            return { ok: false, error: "folder_not_found" };
        }
        let realTarget = resolved;
        try {
            const lst = fs.lstatSync(resolved);
            if (lst.isSymbolicLink()) {
                return { ok: false, error: "blocked_sensitive_root" };
            }
            realTarget = fs.realpathSync(resolved);
        } catch {
            return { ok: false, error: "folder_not_found" };
        }
        const cleanRealTarget = String(realTarget || "").replace(/^[\\\/]{2}[?.][\\\/]+/, "");
        if (isBlockedWorkspacePath(cleanRealTarget) || /^unc(?:[\\\/]|$)/i.test(cleanRealTarget)) {
            return { ok: false, error: "blocked_sensitive_root" };
        }
        try {
            if (!fs.statSync(realTarget).isDirectory()) {
                return { ok: false, error: "folder_not_found" };
            }
        } catch {
            return { ok: false, error: "folder_not_found" };
        }
        // Grant non-inheriting Traverse (X) on parent directories if inside user profile,
        // and inheritable Modify (OI)(CI)M on the workspace folder itself (without slow /T walk).
        const ps = `
$ErrorActionPreference = "Stop"
$target = $env:AGY_GRANT_DIR
$user = $env:AGY_GRANT_USER
$cur = Split-Path -Path $target -Parent
while ($cur -and $cur.Length -gt 3) {
    & icacls.exe $cur /grant ($user + ":(NP)(X)") /C /Q | Out-Null
    $next = Split-Path -Path $cur -Parent
    if ($next -eq $cur) { break }
    $cur = $next
}
& icacls.exe $target /grant ($user + ":(OI)(CI)M") /C /Q | Out-Null
if ($LASTEXITCODE -ne 0) {
    throw ("icacls failed with exit code " + $LASTEXITCODE)
}
Write-Output "OK"
`;
        const res = await runPowerShellScript(ps, {
            AGY_GRANT_DIR: realTarget,
            AGY_GRANT_USER: winUser,
        }, 15000);
        return { ok: res.ok, stderr: res.stderr };
    } catch (err) {
        return { ok: false, error: String(err?.message || err) };
    }
}

async function checkWorkspaceAccess(winUser, folderPath) {
    if (process.platform !== "win32" || !winUser || !folderPath) {
        return { ok: true, hasAccess: true, skipped: true };
    }
    if (!/^AgyAcc_[a-zA-Z0-9_]{2,13}$/.test(String(winUser))) {
        return { ok: false, hasAccess: false, error: "invalid_win_user" };
    }
    try {
        const resolved = path.resolve(folderPath);
        if (isBlockedWorkspacePath(resolved) || !fs.existsSync(resolved)) {
            return { ok: false, hasAccess: false, error: "blocked_or_missing" };
        }
        const lst = fs.lstatSync(resolved);
        if (lst.isSymbolicLink()) {
            return { ok: false, hasAccess: false, error: "blocked_sensitive_root" };
        }
        const realTarget = fs.realpathSync(resolved);
        if (isBlockedWorkspacePath(realTarget) || !fs.statSync(realTarget).isDirectory()) {
            return { ok: false, hasAccess: false, error: "blocked_or_not_dir" };
        }
        const icaclsOut = await new Promise((resolve) => {
            execFile("icacls.exe", [realTarget], { windowsHide: true, timeout: 5000 }, (err, stdout) => {
                resolve(err ? "" : String(stdout || ""));
            });
        });
        const lines = icaclsOut.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const lowUser = String(winUser).toLowerCase();
        const hasEffectiveReadOrWrite = (l) => {
            if (/\(DENY\)|\(N\)|\(IO\)/i.test(l)) return false;
            return /\((?:F|M|W|RX|R)\)/i.test(l);
        };
        const userMatched = lines.some((l) => l.toLowerCase().includes(lowUser) && hasEffectiveReadOrWrite(l));
        const adminMatched = lines.some((l) => /\\(?:Administrators|Администраторы)|S-1-5-32-544/i.test(l) && hasEffectiveReadOrWrite(l));
        const sharedUserAceMatched = lines.some((l) => {
            if (!hasEffectiveReadOrWrite(l)) return false;
            if (/BUILTIN\\(?:Users|Пользователи)|S-1-5-32-545/i.test(l)) return true;
            if (/S-1-5-11/i.test(l)) return true;
            if (/NT AUTHORITY\\/i.test(l) && !/NT AUTHORITY\\(?:SYSTEM|СИСТЕМА|LOCAL SERVICE|NETWORK SERVICE)/i.test(l)) return true;
            return false;
        });
        let currentProcessWritable = false;
        const curEnvUser = String(process.env.USERNAME || "").trim().toLowerCase();
        if (curEnvUser && curEnvUser === lowUser) {
            try {
                fs.accessSync(realTarget, fs.constants.R_OK | fs.constants.W_OK);
                currentProcessWritable = true;
            } catch {}
        }
        return {
            ok: true,
            hasAccess: Boolean(userMatched || sharedUserAceMatched || currentProcessWritable),
            explicitUserAce: userMatched,
            sharedUserAccess: Boolean(sharedUserAceMatched || currentProcessWritable),
            adminAccess: adminMatched,
            folder: realTarget,
            winUser,
        };
    } catch (err) {
        return { ok: false, hasAccess: false, error: String(err?.message || err) };
    }
}

function getProxyMarkerPath(accountId) {
    return path.join(getIsolatedAccountRoot(accountId), ".agy_proxy_registry");
}

const ISOLATED_ENV_FORWARD_KEYS = [
    "ANTIGRAVITY_SERVER_CSRF_TOKEN",
    "AGY_REQUIRE_AUTHENTICATED_UI_BOOTSTRAP",
    "CHROME_DEVTOOLS_MCP_JS",
    "CHROME_DEVTOOLS_MCP_NO_CONFIG_DISCOVERY",
    "CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS",
    "CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS",
    "AGY_BROWSER_ACTIVE_PORT_FILE",
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "AG_LS_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "ag_ls_proxy",
    "no_proxy",
];

/**
 * Builds the minimal environment for the isolated LS (Windows env is case-insensitive).
 * Explicit HTTP(S)_PROXY / ALL_PROXY / AG_LS_PROXY from the parent env wins; otherwise
 * the resolved external OS / port proxy is injected, keeping loopback direct via NO_PROXY.
 */
function buildIsolatedChildEnv({ env, proxy = null, rawPath = "", homeDir = "", sharedBin = "" } = {}) {
    const childEnv = {};
    for (const k of ISOLATED_ENV_FORWARD_KEYS) {
        if (env && env[k] !== undefined && env[k] !== null && String(env[k]) !== "") {
            childEnv[k.toUpperCase()] = String(env[k]);
        }
    }
    // Make LS print ANTIGRAVITY_OPEN_URL so Electron opens OAuth in the primary user's browser
    childEnv["ANTIGRAVITY_VSCODE_HOST"] = "1";

    const hasExplicitProxy = Boolean(childEnv.HTTP_PROXY || childEnv.HTTPS_PROXY || childEnv.ALL_PROXY || childEnv.AG_LS_PROXY);
    if (proxy && !hasExplicitProxy) {
        Object.assign(childEnv, buildProxyEnv(proxy));
    }
    if (proxy || hasExplicitProxy) {
        childEnv.NO_PROXY = mergeNoProxyList(childEnv.NO_PROXY);
    }

    // Build clean PATH excluding primary user's profile directories
    const cleanPath = buildSanitizedChildPath(rawPath, homeDir, sharedBin);
    if (cleanPath) {
        childEnv["PATH"] = cleanPath;
    }
    return childEnv;
}

/**
 * Spawns language_server.exe under the account's dedicated local Windows user
 * via agy-ls-runner.ps1 (LOGON_WITH_PROFILE + Job Object).
 * Returns a standard ChildProcess whose stdout/stderr relay the LS output.
 */
function spawnIsolatedLanguageServer(opts) {
    const {
        accountId,
        winUser,
        binaryPath,
        args,
        env,
        stdinPayload = "",
    } = opts;

    const id = sanitizeId(accountId);
    const { runnerPath } = ensureHelperScripts();
    const credPath = getCredFilePath(id);
    const geminiDir = getIsolatedGeminiDir(id);
    const tempDir = getIsolatedTempDir(id);
    const sharedBin = ensureSharedNodeWrapper();

    if (!fs.existsSync(credPath)) {
        throw new Error(`Windows account credentials missing for ${id}. Re-provision this account.`);
    }
    try { fs.mkdirSync(geminiDir, { recursive: true }); } catch {}
    try { fs.mkdirSync(tempDir, { recursive: true }); } catch {}

    // Pass only safe/required overrides to child LS environment
    const basePathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") || "PATH";
    const proxy = opts.proxy !== undefined
        ? opts.proxy
        : resolveDefaultLaunchProxy(id);
    const childEnv = buildIsolatedChildEnv({
        env,
        proxy,
        rawPath: process.env[basePathKey] || "",
        homeDir: os.homedir(),
        sharedBin,
    });

    const spec = {
        accountId: id,
        winUser,
        credPath,
        binaryPath,
        workingDir: geminiDir,
        tempDir,
        parentPid: process.pid,
        args: Array.isArray(args) ? args : [],
        env: childEnv,
        stdinPayload: String(stdinPayload || ""),
        proxyRegistry: planIsolatedProxyRegistry(getProxyMarkerPath(id), proxy),
    };
    if (proxy) {
        console.log(`[AgyWinIsolation] [${id}] routing isolated LS via ${proxy.redactedUrl || proxy.url} (${proxy.source})`);
    }

    const specB64 = Buffer.from(JSON.stringify(spec), "utf8").toString("base64");
    const proc = spawn(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", runnerPath],
        {
            stdio: ["pipe", "pipe", "pipe"],
            windowsHide: true,
            env: {
                ...process.env,
                AGY_LS_LAUNCH_SPEC_B64: specB64,
            },
        }
    );
    proc.stdin?.on?.("error", () => {});
    proc.stdout?.on?.("error", () => {});
    proc.stderr?.on?.("error", () => {});
    proc.on?.("error", (err) => {
        console.error(`[AgyWinIsolation] [${id}] failed to spawn runner powershell.exe: ${err?.message || err}`);
    });
    return proc;
}


const winIsoApi = {
    get ACCOUNTS_DATA_ROOT() {
        return getAccountsDataRoot();
    },
    getAccountsDataRoot,
    buildNodeWrapperContent,
    setDefaultProxyResolver,
    getSharedAppDir,
    getScriptsDir,
    getCredsDir,
    getCredFilePath,
    getIsolatedAccountRoot,
    getIsolatedGeminiDir,
    getIsolatedTempDir,
    getSharedVaultDir,
    ensureSharedVaultLayout,
    checkWorkspaceAccess,
    buildWinUsername,
    generateStrongPassword,
    parseAgyUsersGroupMembers,
    buildGroupMembersCheckScript,
    buildAdminScriptContent,
    buildRunnerScriptContent,
    buildSanitizedChildPath,
    buildElevatedBootstrapScript,
    isIsolatedAccountProvisionedSync,
    checkWindowsUserExists,
    provisionIsolatedAccount,
    renameIsolatedWinUser,
    removeIsolatedAccount,
    grantWorkspaceAccess,
    isBlockedWorkspacePath,
    scrubClonedIdentityArtifacts,
    stripIdentityKeysDeep,
    buildIsolatedChildEnv,
    planIsolatedProxyRegistry,
    getProxyMarkerPath,
    spawnIsolatedLanguageServer,
    ensureHelperScripts,
};

bootstrap.registerService("winIsolation", winIsoApi);

module.exports = winIsoApi;
