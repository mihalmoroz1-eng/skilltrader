# Starts a portable MariaDB for local Skill Trader development without admin rights.
# Usage: powershell -ExecutionPolicy Bypass -File scripts/start-mariadb.ps1
param(
  # Directory containing bin/mariadbd.exe (the extracted MariaDB Windows ZIP).
  [string]$Base = 'C:\Users\luda-\AppData\Local\Programs\mariadb\mariadb-11.4.14-winx64'
)

$mariadbd = Join-Path $Base 'bin\mariadbd.exe'
if (-not (Test-Path $mariadbd)) {
  Write-Error "mariadbd.exe not found under $Base"
  exit 1
}

if (Get-Process -Name 'mariadbd' -ErrorAction SilentlyContinue) {
  Write-Output 'MariaDB is already running.'
  exit 0
}

$arguments = @("--datadir=$(Join-Path $Base 'data')", '--port=3306', '--bind-address=127.0.0.1')
Start-Process -FilePath $mariadbd -ArgumentList $arguments -WindowStyle Hidden
Write-Output 'MariaDB started on 127.0.0.1:3306 (database: skilltrader).'
