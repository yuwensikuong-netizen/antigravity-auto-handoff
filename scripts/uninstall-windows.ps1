# Antigravity 自动续接助手 - Windows 干净卸载脚本
# 兼容 Windows PowerShell 5.1 与 PowerShell 7+
# 绝对红线：
#   1. 绝不终止运行中的 Antigravity IDE 或 language_server 进程。
#   2. 绝不删除其他插件或用户的 Antigravity 桌面图标。

param(
    [switch]$PurgeData,
    [switch]$NoAutostart,
    [switch]$Yes,
    [string]$HomeDir = ""
)

$ErrorActionPreference = 'Stop'

try {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    [Console]::InputEncoding = [System.Text.Encoding]::UTF8
} catch {
    # 无交互式控制台句柄时忽略编码设置异常
}

$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$ProjectRoot = Split-Path -Parent $ScriptDir
$CliScript = [System.IO.Path]::Combine($ProjectRoot, 'bin', 'agy-handoff.mjs')

$IsIsolatedHome = -not [string]::IsNullOrWhiteSpace($HomeDir)
$TargetHome = if ($IsIsolatedHome) { $HomeDir } else { $env:USERPROFILE }
$DataDir = if (-not $IsIsolatedHome -and -not [string]::IsNullOrWhiteSpace($env:AGY_HANDOFF_HOME)) {
    $env:AGY_HANDOFF_HOME
} else {
    [System.IO.Path]::Combine($TargetHome, '.gemini', 'antigravity', 'auto-handoff')
}

function Test-NodeRuntime {
    param(
        [string]$ExePath,
        [bool]$UseElectronRunAsNode = $false
    )
    if ([string]::IsNullOrWhiteSpace($ExePath) -or -not (Test-Path -LiteralPath $ExePath -PathType Leaf)) {
        return $null
    }

    $hadElectronVar = Test-Path Env:ELECTRON_RUN_AS_NODE
    $prevElectronVar = if ($hadElectronVar) { $env:ELECTRON_RUN_AS_NODE } else { $null }
    $prevEap = $ErrorActionPreference

    try {
        $ErrorActionPreference = 'Continue'
        if ($UseElectronRunAsNode) {
            $env:ELECTRON_RUN_AS_NODE = '1'
        } elseif ($hadElectronVar) {
            Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
        }

        $rawOut = (& $ExePath -p "process.versions && process.versions.node ? process.versions.node : String()" 2>$null | Out-String)
        if ($LASTEXITCODE -ne 0) {
            return $null
        }
        $verStr = $rawOut.Trim()
        if ($verStr -match '^(\d+)\.(\d+)\.(\d+)') {
            $major = [int]$Matches[1]
            $minor = [int]$Matches[2]
            if ($major -gt 22 -or ($major -eq 22 -and $minor -ge 13)) {
                return @{
                    Path = $ExePath
                    Version = $verStr
                    UseElectronRunAsNode = $UseElectronRunAsNode
                }
            }
        }
        return $null
    } catch {
        return $null
    } finally {
        $ErrorActionPreference = $prevEap
        if ($hadElectronVar) {
            $env:ELECTRON_RUN_AS_NODE = $prevElectronVar
        } else {
            Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
        }
    }
}

function Find-CompatibleRuntimeForUninstall {
    $candidates = @()
    if (-not [string]::IsNullOrWhiteSpace($env:AGY_NODE_BIN)) {
        $candidates += $env:AGY_NODE_BIN
    }
    try {
        $cmdList = @(Get-Command node -CommandType Application -ErrorAction SilentlyContinue)
        foreach ($cmd in $cmdList) {
            $cmdPath = if ($cmd.Source) { $cmd.Source } else { $cmd.Definition }
            if (-not [string]::IsNullOrWhiteSpace($cmdPath)) {
                $candidates += $cmdPath
            }
        }
    } catch {
        # 忽略
    }
    if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
        $candidates += [System.IO.Path]::Combine($env:ProgramFiles, 'nodejs', 'node.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $candidates += [System.IO.Path]::Combine($env:LOCALAPPDATA, 'Programs', 'nodejs', 'node.exe')
        $agyToolsDir = [System.IO.Path]::Combine($env:LOCALAPPDATA, 'AntigravityTools')
        if (Test-Path -LiteralPath $agyToolsDir -PathType Container) {
            foreach ($d in @(Get-ChildItem -LiteralPath $agyToolsDir -Filter 'node-*' -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending)) {
                $candidates += [System.IO.Path]::Combine($d.FullName, 'node.exe')
            }
        }
    }
    if (-not [string]::IsNullOrWhiteSpace($env:NVM_SYMLINK)) {
        $candidates += [System.IO.Path]::Combine($env:NVM_SYMLINK, 'node.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:APPDATA)) {
        $nvmDir = [System.IO.Path]::Combine($env:APPDATA, 'nvm')
        if (Test-Path -LiteralPath $nvmDir -PathType Container) {
            foreach ($d in @(Get-ChildItem -LiteralPath $nvmDir -Filter 'v*' -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending)) {
                $candidates += [System.IO.Path]::Combine($d.FullName, 'node.exe')
            }
        }
    }
    if (-not [string]::IsNullOrWhiteSpace($env:USERPROFILE)) {
        $candidates += [System.IO.Path]::Combine($env:USERPROFILE, '.volta', 'bin', 'node.exe')
    }

    foreach ($cand in $candidates) {
        if ([string]::IsNullOrWhiteSpace($cand)) { continue }
        $isAntigravityExe = ([System.IO.Path]::GetFileName($cand) -match '(?i)^Antigravity(\s*-\s*Insiders)?\.exe$')
        $rt = Test-NodeRuntime -ExePath $cand -UseElectronRunAsNode:$isAntigravityExe
        if ($null -ne $rt) { return $rt }
    }

    $electronCandidates = @()
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $electronCandidates += [System.IO.Path]::Combine($env:LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe')
        $electronCandidates += [System.IO.Path]::Combine($env:LOCALAPPDATA, 'Programs', 'Antigravity - Insiders', 'Antigravity - Insiders.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
        $electronCandidates += [System.IO.Path]::Combine($env:ProgramFiles, 'Antigravity', 'Antigravity.exe')
        $electronCandidates += [System.IO.Path]::Combine($env:ProgramFiles, 'Antigravity - Insiders', 'Antigravity - Insiders.exe')
    }
    foreach ($ec in $electronCandidates) {
        $rt = Test-NodeRuntime -ExePath $ec -UseElectronRunAsNode:$true
        if ($null -ne $rt) { return $rt }
    }

    return $null
}

function Stop-DaemonPidSafely {
    param(
        [int]$TargetPid
    )
    if ($TargetPid -le 0) { return }
    try {
        $procInfo = $null
        if (Get-Command Get-CimInstance -ErrorAction SilentlyContinue) {
            $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $TargetPid" -ErrorAction SilentlyContinue
        } elseif (Get-Command Get-WmiObject -ErrorAction SilentlyContinue) {
            $procInfo = Get-WmiObject Win32_Process -Filter "ProcessId = $TargetPid" -ErrorAction SilentlyContinue
        }
        if ($null -ne $procInfo -and -not [string]::IsNullOrWhiteSpace($procInfo.CommandLine)) {
            if ($procInfo.CommandLine -match 'agy-handoff') {
                Stop-Process -Id $TargetPid -Force -ErrorAction SilentlyContinue
                Write-Host "[OK] 已停止守护进程 (PID: $TargetPid)" -ForegroundColor Green
            }
        }
    } catch {
        # 进程已退出或无权限时忽略
    }
}

Write-Host ">> 开始卸载 Antigravity 自动续接助手..." -ForegroundColor Cyan

# 交互确认（仅当 --purge-data 且未传 -Yes 时）
$ShouldPurge = $PurgeData.IsPresent
if ($ShouldPurge -and -not $Yes.IsPresent) {
    $ans = Read-Host "是否确认彻底删除 $DataDir（包含个人配置与交接归档）？[y/N]"
    if ($ans -notmatch '^(y|yes)$') {
        $ShouldPurge = $false
        Write-Host "[信息] 已取消全删，将保留个人配置与交接归档: $DataDir" -ForegroundColor Yellow
    }
}

# 1. 若发现兼容 Node 运行时且 CLI 存在，优先调用统一卸载逻辑
$runtime = Find-CompatibleRuntimeForUninstall
if ($null -ne $runtime -and (Test-Path -LiteralPath $CliScript -PathType Leaf)) {
    $hadElectronVar = Test-Path Env:ELECTRON_RUN_AS_NODE
    $prevElectronVar = if ($hadElectronVar) { $env:ELECTRON_RUN_AS_NODE } else { $null }
    try {
        if ($runtime.UseElectronRunAsNode) {
            $env:ELECTRON_RUN_AS_NODE = '1'
        } elseif ($hadElectronVar) {
            Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
        }
        $uninstallArgs = @($CliScript, 'uninstall', '--yes')
        if ($ShouldPurge) {
            $uninstallArgs += '--purge-data'
        }
        if ($NoAutostart.IsPresent -or $IsIsolatedHome) {
            $uninstallArgs += '--no-autostart'
        }
        if ($IsIsolatedHome) {
            $uninstallArgs += @('--home', $HomeDir)
        }
        & $runtime.Path @uninstallArgs | Out-Host
    } catch {
        Write-Host "[提示] Node 卸载调用异常，继续执行纯 PowerShell 兜底清理..." -ForegroundColor Yellow
    } finally {
        if ($hadElectronVar) {
            $env:ELECTRON_RUN_AS_NODE = $prevElectronVar
        } else {
            Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
        }
    }
}

# 2. 纯 PowerShell 幂等清理与无 Node 兜底清理

# 2.1 读取 bridge.json / daemon.pid 并安全停止 agy-handoff 守护进程
$candidatePids = @()
$bridgeFile = [System.IO.Path]::Combine($DataDir, 'bridge.json')
if (Test-Path -LiteralPath $bridgeFile -PathType Leaf) {
    try {
        $bridgeObj = Get-Content -LiteralPath $bridgeFile -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($null -ne $bridgeObj -and $null -ne $bridgeObj.pid) {
            $candidatePids += [int]$bridgeObj.pid
        }
    } catch {
        # 忽略损坏的 bridge.json
    }
}
$pidFile = [System.IO.Path]::Combine($DataDir, 'daemon.pid')
if (Test-Path -LiteralPath $pidFile -PathType Leaf) {
    try {
        $pidText = (Get-Content -LiteralPath $pidFile -Raw -Encoding UTF8).Trim()
        if ($pidText -match '^\d+$') {
            $candidatePids += [int]$pidText
        }
    } catch {
        # 忽略
    }
}
foreach ($p in ($candidatePids | Select-Object -Unique)) {
    Stop-DaemonPidSafely -TargetPid $p
}

# 2.2 移除自启计划任务与注册表 Run 项（隔离测试或 -NoAutostart 时跳过宿主机全局注册）
if (-not $NoAutostart.IsPresent -and -not $IsIsolatedHome) {
    $taskNames = @('AntigravityAutoHandoffDaemon', 'AntigravityAutoHandoff')
    $prevEap = $ErrorActionPreference
    try {
        $ErrorActionPreference = 'Continue'
        if (Get-Command schtasks.exe -ErrorAction SilentlyContinue) {
            foreach ($tn in $taskNames) {
                & schtasks.exe /Query /TN $tn 1>$null 2>$null
                if ($LASTEXITCODE -eq 0) {
                    & schtasks.exe /Delete /TN $tn /F 1>$null 2>$null
                    if ($LASTEXITCODE -eq 0) {
                        Write-Host "[OK] 已移除计划任务: $tn" -ForegroundColor Green
                    }
                }
            }
        }
    } catch {
        # 忽略计划任务查询/删除异常
    } finally {
        $ErrorActionPreference = $prevEap
    }

    $runKeyPath = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    if (Test-Path -LiteralPath $runKeyPath) {
        foreach ($tn in $taskNames) {
            try {
                $runProps = Get-ItemProperty -LiteralPath $runKeyPath -Name $tn -ErrorAction SilentlyContinue
                if ($null -ne $runProps) {
                    Remove-ItemProperty -LiteralPath $runKeyPath -Name $tn -ErrorAction SilentlyContinue
                    Write-Host "[OK] 已移除开机自启注册表项: $tn" -ForegroundColor Green
                }
            } catch {
                # 忽略
            }
        }
    }
}

# 2.3 移除 Startup 目录中的自启 VBS
$startupPaths = @(
    [System.IO.Path]::Combine($TargetHome, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'AntigravityAutoHandoffDaemon.vbs')
)
if (-not $IsIsolatedHome) {
    try {
        $realStartup = [Environment]::GetFolderPath('Startup')
        if (-not [string]::IsNullOrWhiteSpace($realStartup)) {
            $startupPaths += [System.IO.Path]::Combine($realStartup, 'AntigravityAutoHandoffDaemon.vbs')
        }
    } catch {
        # 忽略
    }
}
foreach ($sp in ($startupPaths | Select-Object -Unique)) {
    if (Test-Path -LiteralPath $sp -PathType Leaf) {
        Remove-Item -LiteralPath $sp -Force -ErrorAction SilentlyContinue
        Write-Host "[OK] 已移除启动项脚本: $sp" -ForegroundColor Green
    }
}

# 2.4 移除桌面与开始菜单快捷方式（Antigravity 自动续接助手.lnk）
$lnkName = 'Antigravity 自动续接助手.lnk'
$lnkPaths = @(
    [System.IO.Path]::Combine($TargetHome, 'Desktop', $lnkName),
    [System.IO.Path]::Combine($TargetHome, '桌面', $lnkName),
    [System.IO.Path]::Combine($TargetHome, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', $lnkName)
)
if (-not $IsIsolatedHome) {
    try {
        $realDesktop = [Environment]::GetFolderPath('Desktop')
        if (-not [string]::IsNullOrWhiteSpace($realDesktop)) {
            $lnkPaths += [System.IO.Path]::Combine($realDesktop, $lnkName)
        }
        $realPrograms = [Environment]::GetFolderPath('Programs')
        if (-not [string]::IsNullOrWhiteSpace($realPrograms)) {
            $lnkPaths += [System.IO.Path]::Combine($realPrograms, $lnkName)
        }
    } catch {
        # 忽略
    }
}
foreach ($lp in ($lnkPaths | Select-Object -Unique)) {
    if (Test-Path -LiteralPath $lp -PathType Leaf) {
        Remove-Item -LiteralPath $lp -Force -ErrorAction SilentlyContinue
        Write-Host "[OK] 已移除快捷方式: $lp" -ForegroundColor Green
    }
}

# 2.5 移除 CLI 入口与轻量插件目录
$cmdWrapper = [System.IO.Path]::Combine($TargetHome, '.local', 'bin', 'agy-handoff.cmd')
if (Test-Path -LiteralPath $cmdWrapper -PathType Leaf) {
    Remove-Item -LiteralPath $cmdWrapper -Force -ErrorAction SilentlyContinue
    Write-Host "[OK] 已移除 CLI 入口: $cmdWrapper" -ForegroundColor Green
}

$pluginTarget = [System.IO.Path]::Combine($TargetHome, '.gemini', 'config', 'plugins', 'antigravity-auto-handoff')
if (Test-Path -LiteralPath $pluginTarget) {
    Remove-Item -LiteralPath $pluginTarget -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "[OK] 已移除插件目录: $pluginTarget" -ForegroundColor Green
}

# 2.6 清理或彻底删除数据目录
if (Test-Path -LiteralPath $DataDir -PathType Container) {
    if ($ShouldPurge) {
        Remove-Item -LiteralPath $DataDir -Recurse -Force -ErrorAction SilentlyContinue
        Write-Host "[OK] 已彻底删除数据目录: $DataDir" -ForegroundColor Green
    } else {
        foreach ($tmpFile in @('bridge.json', 'daemon.pid', 'AntigravityAutoHandoffDaemon.vbs', 'AntigravityAutoHandoffPanel.vbs')) {
            $tf = [System.IO.Path]::Combine($DataDir, $tmpFile)
            if (Test-Path -LiteralPath $tf -PathType Leaf) {
                Remove-Item -LiteralPath $tf -Force -ErrorAction SilentlyContinue
            }
        }
        $locksDir = [System.IO.Path]::Combine($DataDir, 'locks')
        if (Test-Path -LiteralPath $locksDir -PathType Container) {
            Remove-Item -LiteralPath $locksDir -Recurse -Force -ErrorAction SilentlyContinue
        }
        Write-Host "[信息] 已清理临时运行文件，保留个人配置与交接归档: $DataDir" -ForegroundColor Cyan
    }
}

Write-Host ""
Write-Host "[完成] Antigravity 自动续接助手已干净卸载。" -ForegroundColor Green
exit 0
