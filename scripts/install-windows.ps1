# Antigravity 自动续接助手 - Windows 一键安装与启动脚本
# 兼容 Windows PowerShell 5.1 与 PowerShell 7+
# 绝对红线：
#   1. 严禁终止正在运行的 Antigravity / language_server / antigravity-codex-theme 进程。
#   2. 仅部署轻量级 Stop Hook，绝不注入 PreInvocation Hook。

param(
    [switch]$OpenPanel,
    [switch]$NoAutostart,
    [switch]$NoLnk,
    [switch]$WithDesktopShortcut,
    [string]$HomeDir = "",
    [string]$NodeBin = ""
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

if (-not (Test-Path -LiteralPath $CliScript -PathType Leaf)) {
    Write-Host "[错误] 未找到核心 CLI 脚本: $CliScript" -ForegroundColor Red
    exit 1
}

$TargetHome = if (-not [string]::IsNullOrWhiteSpace($HomeDir)) { $HomeDir } else { $env:USERPROFILE }
$IsIsolatedHome = -not [string]::IsNullOrWhiteSpace($HomeDir)
$DataDir = if (-not $IsIsolatedHome -and -not [string]::IsNullOrWhiteSpace($env:AGY_HANDOFF_HOME)) {
    $env:AGY_HANDOFF_HOME
} else {
    [System.IO.Path]::Combine($TargetHome, '.gemini', 'antigravity', 'auto-handoff')
}

function Stop-OwnHandoffDaemonSafely {
    param(
        [string]$TargetDataDir
    )
    if ([string]::IsNullOrWhiteSpace($TargetDataDir)) { return }
    $candidatePids = @()
    $bridgeFile = [System.IO.Path]::Combine($TargetDataDir, 'bridge.json')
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
    $pidFile = [System.IO.Path]::Combine($TargetDataDir, 'daemon.pid')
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
        if ($p -le 0) { continue }
        try {
            $procInfo = $null
            if (Get-Command Get-CimInstance -ErrorAction SilentlyContinue) {
                $procInfo = Get-CimInstance Win32_Process -Filter "ProcessId = $p" -ErrorAction SilentlyContinue
            } elseif (Get-Command Get-WmiObject -ErrorAction SilentlyContinue) {
                $procInfo = Get-WmiObject Win32_Process -Filter "ProcessId = $p" -ErrorAction SilentlyContinue
            }
            if ($null -ne $procInfo -and -not [string]::IsNullOrWhiteSpace($procInfo.CommandLine)) {
                if (($procInfo.CommandLine -match '(?i)agy-handoff') -and ($procInfo.CommandLine -match '(?i)\bdaemon\b') -and ($procInfo.CommandLine -notmatch '(?i)--type=') -and ($procInfo.CommandLine -notmatch '(?i)language_server')) {
                    Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
                    Start-Sleep -Milliseconds 150
                }
            }
        } catch {
            # 进程已退出或无权限时忽略
        }
    }
}

# 快速路径：已为当前项目仓库完成安装且插件就绪时，直接打开中文控制面板
if ($OpenPanel.IsPresent -and -not $IsIsolatedHome) {
    $CmdWrapper = [System.IO.Path]::Combine($env:USERPROFILE, '.local', 'bin', 'agy-handoff.cmd')
    $HooksJson = [System.IO.Path]::Combine($env:USERPROFILE, '.gemini', 'config', 'plugins', 'antigravity-auto-handoff', 'hooks.json')
    if ((Test-Path -LiteralPath $CmdWrapper -PathType Leaf) -and (Test-Path -LiteralPath $HooksJson -PathType Leaf)) {
        try {
            $cmdText = Get-Content -LiteralPath $CmdWrapper -Raw -Encoding UTF8
            if (-not [string]::IsNullOrWhiteSpace($cmdText) -and $cmdText.IndexOf($CliScript, [System.StringComparison]::OrdinalIgnoreCase) -ge 0) {
                Write-Host ">> 检测到已完成安装，正在直接打开中文控制面板..." -ForegroundColor Cyan
                & $CmdWrapper open-panel | Out-Host
                if ($LASTEXITCODE -eq 0) {
                    exit 0
                }
                Write-Host "[提示] 快速启动返回退出码 $LASTEXITCODE，正在执行环境自检与修复安装..." -ForegroundColor Yellow
            }
        } catch {
            Write-Host "[提示] 读取已有启动入口失败，正在重新执行安装配置..." -ForegroundColor Yellow
        }
    }
}

function Test-NodeRuntime {
    param(
        [string]$ExePath,
        [bool]$UseElectronRunAsNode = $false
    )
    if ([string]::IsNullOrWhiteSpace($ExePath)) {
        return $null
    }
    if (-not (Test-Path -LiteralPath $ExePath -PathType Leaf)) {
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

function Get-SortedVersionedExeCandidates {
    param(
        [string]$BaseDir,
        [string]$DirFilter,
        [string]$RelativeExe = 'node.exe'
    )
    $results = @()
    if ([string]::IsNullOrWhiteSpace($BaseDir) -or -not (Test-Path -LiteralPath $BaseDir -PathType Container)) {
        return $results
    }
    $dirs = @(Get-ChildItem -LiteralPath $BaseDir -Filter $DirFilter -Directory -ErrorAction SilentlyContinue | Sort-Object -Property @{
        Expression = {
            if ($_.Name -match '(\d+)\.(\d+)\.(\d+)') {
                return ([int64]$Matches[1] * 1000000000L) + ([int64]$Matches[2] * 1000000L) + [int64]$Matches[3]
            }
            if ($_.Name -match '(\d+)\.(\d+)') {
                return ([int64]$Matches[1] * 1000000000L) + ([int64]$Matches[2] * 1000000L)
            }
            return 0L
        }
        Descending = $true
    })
    foreach ($d in $dirs) {
        $results += [System.IO.Path]::Combine($d.FullName, $RelativeExe)
    }
    return $results
}

function Find-CompatibleRuntime {
    param(
        [string]$PreferredNodeBin
    )

    $directCandidates = @()

    # 1) 显式传入的 -NodeBin 或环境变量 AGY_NODE_BIN
    if (-not [string]::IsNullOrWhiteSpace($PreferredNodeBin)) {
        $directCandidates += $PreferredNodeBin
    }
    if (-not [string]::IsNullOrWhiteSpace($env:AGY_NODE_BIN)) {
        $directCandidates += $env:AGY_NODE_BIN
    }

    # 2) PATH 中的 node 命令
    try {
        $cmdList = @(Get-Command node -CommandType Application -ErrorAction SilentlyContinue)
        foreach ($cmd in $cmdList) {
            $cmdPath = if ($cmd.Source) { $cmd.Source } else { $cmd.Definition }
            if (-not [string]::IsNullOrWhiteSpace($cmdPath)) {
                $directCandidates += $cmdPath
            }
        }
    } catch {
        # 忽略 Get-Command 探测异常
    }

    # 3) 常见 Node.js 安装目录与版本管理器目录
    if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
        $directCandidates += [System.IO.Path]::Combine($env:ProgramFiles, 'nodejs', 'node.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $directCandidates += [System.IO.Path]::Combine($env:LOCALAPPDATA, 'Programs', 'nodejs', 'node.exe')
        $directCandidates += Get-SortedVersionedExeCandidates -BaseDir ([System.IO.Path]::Combine($env:LOCALAPPDATA, 'AntigravityTools')) -DirFilter 'node-*'
    }
    if (-not [string]::IsNullOrWhiteSpace($env:NVM_SYMLINK)) {
        $directCandidates += [System.IO.Path]::Combine($env:NVM_SYMLINK, 'node.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:APPDATA)) {
        $directCandidates += Get-SortedVersionedExeCandidates -BaseDir ([System.IO.Path]::Combine($env:APPDATA, 'nvm')) -DirFilter 'v*'
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $directCandidates += Get-SortedVersionedExeCandidates -BaseDir ([System.IO.Path]::Combine($env:LOCALAPPDATA, 'fnm_multishells')) -DirFilter '*'
    }
    if (-not [string]::IsNullOrWhiteSpace($env:USERPROFILE)) {
        $directCandidates += [System.IO.Path]::Combine($env:USERPROFILE, '.volta', 'bin', 'node.exe')
        $scoopApps = [System.IO.Path]::Combine($env:USERPROFILE, 'scoop', 'apps')
        if (Test-Path -LiteralPath $scoopApps -PathType Container) {
            $scoopNodeDirs = @(Get-ChildItem -LiteralPath $scoopApps -Filter 'nodejs*' -Directory -ErrorAction SilentlyContinue)
            foreach ($sd in $scoopNodeDirs) {
                $directCandidates += [System.IO.Path]::Combine($sd.FullName, 'current', 'node.exe')
            }
        }
    }

    foreach ($cand in $directCandidates) {
        if ([string]::IsNullOrWhiteSpace($cand)) { continue }
        $isAntigravityExe = ([System.IO.Path]::GetFileName($cand) -match '(?i)^Antigravity(\s*-\s*Insiders)?\.exe$')
        $rt = Test-NodeRuntime -ExePath $cand -UseElectronRunAsNode:$isAntigravityExe
        if ($null -ne $rt) {
            return $rt
        }
    }

    # 4) 零 Node 兜底：复用 Antigravity 桌面端内置 Electron Node 运行时 (ELECTRON_RUN_AS_NODE=1)
    $electronCandidates = @()
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $electronCandidates += [System.IO.Path]::Combine($env:LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
        $electronCandidates += [System.IO.Path]::Combine($env:ProgramFiles, 'Antigravity', 'Antigravity.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:LOCALAPPDATA)) {
        $electronCandidates += [System.IO.Path]::Combine($env:LOCALAPPDATA, 'Programs', 'Antigravity - Insiders', 'Antigravity - Insiders.exe')
    }
    if (-not [string]::IsNullOrWhiteSpace($env:ProgramFiles)) {
        $electronCandidates += [System.IO.Path]::Combine($env:ProgramFiles, 'Antigravity - Insiders', 'Antigravity - Insiders.exe')
    }

    foreach ($ec in $electronCandidates) {
        $rt = Test-NodeRuntime -ExePath $ec -UseElectronRunAsNode:$true
        if ($null -ne $rt) {
            return $rt
        }
    }

    return $null
}

Write-Host ">> 正在启动 Antigravity 自动续接助手 Windows 安装向导..." -ForegroundColor Cyan

$runtime = Find-CompatibleRuntime -PreferredNodeBin $NodeBin
if ($null -eq $runtime) {
    Write-Host ""
    Write-Host "[错误] 未检测到版本号 >= 22.13 的 Node.js，也未找到可用的 Antigravity 内置运行时！" -ForegroundColor Red
    Write-Host "解决办法（任选其一）：" -ForegroundColor Yellow
    Write-Host "  1. 安装 Node.js 22 LTS 或 24 LTS（官网: https://nodejs.org/ ），安装后重新双击运行本脚本；"
    Write-Host "  2. 或先安装 Antigravity 桌面客户端（本助手可直接复用其内置运行时，无需单独装 Node）；"
    Write-Host "  3. 或在命令行指定路径：powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1 -NodeBin `"C:\path\to\node.exe`""
    exit 1
}

if ($runtime.UseElectronRunAsNode) {
    Write-Host "[OK] 未检测到独立 Node.js，已自动启用 Antigravity 内置运行时 (Node $($runtime.Version)): $($runtime.Path)" -ForegroundColor Green
} else {
    Write-Host "[OK] 已锁定 Node.js 运行时 (v$($runtime.Version)): $($runtime.Path)" -ForegroundColor Green
}

$hadElectronVar = Test-Path Env:ELECTRON_RUN_AS_NODE
$prevElectronVar = if ($hadElectronVar) { $env:ELECTRON_RUN_AS_NODE } else { $null }

try {
    if ($runtime.UseElectronRunAsNode) {
        $env:ELECTRON_RUN_AS_NODE = '1'
    } elseif ($hadElectronVar) {
        Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    }

    $installArgs = @($CliScript, 'install', '--node-bin', $runtime.Path)
    if ($IsIsolatedHome) {
        $installArgs += @('--home', $HomeDir)
    }
    if ($NoLnk.IsPresent -or $IsIsolatedHome) {
        $installArgs += '--no-lnk'
    }
    if ($NoAutostart.IsPresent) {
        $installArgs += '--no-autostart'
    }
    if ($WithDesktopShortcut.IsPresent) {
        $installArgs += '--with-desktop-shortcut'
    }

    & $runtime.Path @installArgs | Out-Host
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[错误] 核心安装步骤执行失败（退出码: $LASTEXITCODE）。" -ForegroundColor Red
        exit $LASTEXITCODE
    }

    # 非隔离模式下，确保 %USERPROFILE%\.local\bin 位于用户级 PATH 中
    if (-not $IsIsolatedHome) {
        $localBin = [System.IO.Path]::Combine($TargetHome, '.local', 'bin')
        try {
            $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
            $segments = @()
            if (-not [string]::IsNullOrWhiteSpace($userPath)) {
                $segments = @($userPath -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
            }
            $alreadyInPath = $false
            foreach ($seg in $segments) {
                if ($seg.TrimEnd('\').Equals($localBin.TrimEnd('\'), [System.StringComparison]::OrdinalIgnoreCase)) {
                    $alreadyInPath = $true
                    break
                }
            }
            if (-not $alreadyInPath) {
                $newUserPath = if ($segments.Count -gt 0) { ($segments + $localBin) -join ';' } else { $localBin }
                [Environment]::SetEnvironmentVariable('Path', $newUserPath, 'User')
                Write-Host "[OK] 已将 $localBin 加入当前用户环境变量 PATH（新开终端后可直接运行 agy-handoff）。" -ForegroundColor Green
            }
            $procSegments = @($env:Path -split ';' | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
            $inProc = $false
            foreach ($seg in $procSegments) {
                if ($seg.TrimEnd('\').Equals($localBin.TrimEnd('\'), [System.StringComparison]::OrdinalIgnoreCase)) {
                    $inProc = $true
                    break
                }
            }
            if (-not $inProc) {
                $env:Path = "$localBin;$env:Path"
            }
        } catch {
            Write-Host "[提示] 未能自动写入用户 PATH（$($_.Exception.Message)），但不影响桌面快捷方式与面板使用。" -ForegroundColor Yellow
        }
    }

    if ($OpenPanel.IsPresent) {
        if (-not $IsIsolatedHome -and -not $NoAutostart.IsPresent) {
            Stop-OwnHandoffDaemonSafely -TargetDataDir $DataDir
        }
        $openArgs = @($CliScript, 'open-panel')
        if ($IsIsolatedHome) {
            $openArgs += @('--home', $HomeDir)
        }
        & $runtime.Path @openArgs | Out-Host
        if ($LASTEXITCODE -ne 0) {
            Write-Host "[错误] 打开中文控制面板失败（退出码: $LASTEXITCODE）。" -ForegroundColor Red
            exit $LASTEXITCODE
        }
    } elseif (-not $IsIsolatedHome -and -not $NoAutostart.IsPresent) {
        # 非隔离常规安装完成后立即静默拉起守护进程（通过无句柄继承的 VBS / Start-Process），确保 doctor 立即全绿
        Stop-OwnHandoffDaemonSafely -TargetDataDir $DataDir
        Write-Host ">> 正在静默启动后台守护进程..." -ForegroundColor Cyan
        & $runtime.Path $CliScript open-panel --no-open | Out-Host
        if ($LASTEXITCODE -ne 0) {
            Write-Host "[警告] 后台守护进程未能自动拉起（退出码: $LASTEXITCODE），可稍后运行 agy-handoff doctor 排查。" -ForegroundColor Yellow
        }
    }

    Write-Host ""
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host " Antigravity 自动续接助手 安装与配置已完成！" -ForegroundColor Green
    Write-Host "============================================================" -ForegroundColor Cyan
    Write-Host "零基础使用指引："
    Write-Host "  1. 以后随时从开始菜单「Antigravity 自动续接助手」、仓库「点我一键启动或设置.bat」，或在 Antigravity「设置 -> 自动续接」中管理配置。"
    Write-Host "  2. 若安装前 Antigravity 客户端已经处于打开状态，请彻底退出 Antigravity（包括右下角系统托盘图标），再从已补全 --remote-debugging-port=0 参数的桌面/任务栏/开始菜单快捷方式重新打开一次，以激活聊天框「🔄 续接」悬浮胶囊与设置页签。"
    Write-Host "  3. 命令行自检（新开终端）：agy-handoff doctor"
    Write-Host "  4. 干净卸载：powershell -NoProfile -ExecutionPolicy Bypass -File scripts\uninstall-windows.ps1"
    Write-Host ""
} finally {
    if ($hadElectronVar) {
        $env:ELECTRON_RUN_AS_NODE = $prevElectronVar
    } else {
        Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
    }
}

exit 0
