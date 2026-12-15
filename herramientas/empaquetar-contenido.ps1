<#
  Prepara la carpeta de himnos que va DENTRO del instalador completo.
  Copia las diapositivas, el índice y letras.json, y convierte el audio a Opus (mucho más liviano).
  Requiere FFmpeg (winget install Gyan.FFmpeg.Essentials).

  Uso:  powershell -File empaquetar-contenido.ps1 -Carpeta "<carpeta de himnos>" [-Destino ..\contenido-app] [-Kbps 48]
  Se puede repetir: solo convierte lo que falta o cambió. Nunca modifica la carpeta original.
#>
param(
  [Parameter(Mandatory)][string]$Carpeta,
  [string]$Destino,
  [int]$Kbps = 48,
  [int]$Hilos = [Environment]::ProcessorCount,
  # Uso interno: un proceso trabajador convierte la lista de este archivo.
  [string]$Lista
)
$ErrorActionPreference = 'Stop'

function Buscar-FFmpeg {
  $c = Get-Command ffmpeg -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  $p = Get-ChildItem "$env:LOCALAPPDATA\Microsoft\WinGet\Packages" -Recurse -Filter ffmpeg.exe -ErrorAction SilentlyContinue | Select-Object -First 1
  if ($p) { return $p.FullName }
  throw 'No encuentro FFmpeg. Instálelo con: winget install Gyan.FFmpeg.Essentials'
}

# ---------- Modo trabajador ----------
if ($Lista) {
  $ff = Buscar-FFmpeg
  foreach ($linea in [IO.File]::ReadAllLines($Lista, [Text.Encoding]::UTF8)) {
    $origen, $destino = $linea -split "`t"
    $tmp = "$destino.tmp.opus"
    & $ff -hide_banner -loglevel error -y -i $origen -map 0:a:0 -c:a libopus -b:a "${Kbps}k" -vbr on `
      -compression_level 10 -application audio -map_metadata -1 $tmp
    if ($LASTEXITCODE -eq 0) { Move-Item -Force $tmp $destino } else { Remove-Item $tmp -ErrorAction SilentlyContinue; Write-Warning "Falló: $origen" }
  }
  exit 0
}

# ---------- Carpeta de origen ----------
$raiz = $Carpeta
if (-not (Test-Path (Join-Path $raiz 'Letra'))) {
  $sub = Get-ChildItem $raiz -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'Letra') } | Select-Object -First 1
  if (-not $sub) { throw "No encuentro la carpeta Letra en $Carpeta" }
  $raiz = $sub.FullName
}
if (-not $Destino) { $Destino = Join-Path (Split-Path -Parent $MyInvocation.MyCommand.Path) '..\contenido-app' }
$Destino = [IO.Path]::GetFullPath($Destino)
New-Item -ItemType Directory -Force $Destino | Out-Null
Write-Host "Origen:  $raiz"
Write-Host "Destino: $Destino"

# ---------- Diapositivas, índice y letras ----------
$t0 = Get-Date
# Plantillas (plantillas.json + Plantillas/): imágenes compartidas por varios himnos. Esos himnos
# ya no llevan sus diapositivas: la letra se dibuja sobre la plantilla. plantillas.json se toma
# del origen si lo tiene; si no, se conserva el del destino.
if (Test-Path (Join-Path $raiz 'plantillas.json')) { Copy-Item (Join-Path $raiz 'plantillas.json') $Destino -Force }
if (Test-Path (Join-Path $raiz 'Plantillas')) {
  & robocopy (Join-Path $raiz 'Plantillas') (Join-Path $Destino 'Plantillas') /E /NFL /NDL /NJH /NJS /NP /R:1 /W:1 | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "robocopy falló copiando Plantillas ($LASTEXITCODE)" }
}
$conPlantilla = New-Object 'System.Collections.Generic.HashSet[int]'
$jsonPl = Join-Path $Destino 'plantillas.json'
if (Test-Path $jsonPl) {
  foreach ($pl in (Get-Content $jsonPl -Raw -Encoding UTF8 | ConvertFrom-Json).plantillas) {
    foreach ($parte in ([string]$pl.himnos -split ',')) {
      $a, $b = ($parte -split '-') | ForEach-Object { [int]$_.Trim() }
      if (-not $b) { $b = $a }
      for ($n = $a; $n -le $b; $n++) { [void]$conPlantilla.Add($n) }
    }
  }
}
$sinDiapositivas = @(Get-ChildItem (Join-Path $raiz 'Letra') -Directory |
  Where-Object { $_.Name -match '^(\d+)' -and $conPlantilla.Contains([int]$Matches[1]) } | ForEach-Object Name)
$excluir = @()
if ($sinDiapositivas.Count) { $excluir = @('/XD') + $sinDiapositivas }
& robocopy (Join-Path $raiz 'Letra') (Join-Path $Destino 'Letra') '*.jpg' '*.jpeg' '*.png' '*.webp' /E /XF 'Thumbs.db' '.DS_Store' @excluir /NFL /NDL /NJH /NJS /NP /R:1 /W:1 | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy falló copiando Letra ($LASTEXITCODE)" }
foreach ($d in $sinDiapositivas) {
  $dd = Join-Path $Destino "Letra\$d"
  if (Test-Path $dd) { Remove-Item $dd -Recurse -Force }
}
if ($conPlantilla.Count) { Write-Host "Himnos con plantilla (sin diapositivas): $($conPlantilla.Count)" }
New-Item -ItemType Directory -Force (Join-Path $Destino 'Resources') | Out-Null
Copy-Item (Join-Path $raiz 'Resources\index.html') (Join-Path $Destino 'Resources\index.html') -Force
if (Test-Path (Join-Path $raiz 'letras.json')) { Copy-Item (Join-Path $raiz 'letras.json') $Destino -Force }
else { Write-Warning 'No hay letras.json: el instalador solo tendrá las imágenes (sin «letra generada»).' }
Write-Host ("Diapositivas e índice copiados ({0:N0} s)" -f ((Get-Date) - $t0).TotalSeconds)

# ---------- Audio a Opus ----------
$pendientes = New-Object System.Collections.Generic.List[string]
$esperados = New-Object 'System.Collections.Generic.HashSet[string]' ([StringComparer]::OrdinalIgnoreCase)
foreach ($modo in Get-ChildItem (Join-Path $raiz 'Musica') -Directory) {
  $dirDest = Join-Path $Destino "Musica\$($modo.Name)"
  New-Item -ItemType Directory -Force $dirDest | Out-Null
  foreach ($f in Get-ChildItem $modo.FullName -File | Where-Object { $_.Extension -match '^\.(mp3|m4a|wav|ogg|opus)$' }) {
    $dest = Join-Path $dirDest ($f.BaseName + '.opus')
    [void]$esperados.Add($dest)
    if ((Test-Path $dest) -and (Get-Item $dest).LastWriteTime -ge $f.LastWriteTime) { continue }
    $pendientes.Add("$($f.FullName)`t$dest")
  }
  # Quitar audios que ya no están en el origen
  Get-ChildItem $dirDest -File | Where-Object { -not $esperados.Contains($_.FullName) } | Remove-Item -Force
}
Write-Host "Audios por convertir: $($pendientes.Count) (Opus $Kbps kbps, $Hilos procesos)"
if ($pendientes.Count) {
  $t0 = Get-Date
  $listas = @()
  $procs = for ($i = 0; $i -lt $Hilos; $i++) {
    $parte = for ($j = $i; $j -lt $pendientes.Count; $j += $Hilos) { $pendientes[$j] }
    if (-not $parte) { continue }
    $archivo = Join-Path ([IO.Path]::GetTempPath()) "empaquetar-$PID-$i.txt"
    [IO.File]::WriteAllLines($archivo, [string[]]$parte, (New-Object Text.UTF8Encoding $false))
    $listas += $archivo
    Start-Process powershell -WindowStyle Hidden -PassThru -ArgumentList @(
      '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$PSCommandPath`"", '-Carpeta', "`"$Carpeta`"",
      '-Kbps', $Kbps, '-Lista', "`"$archivo`"")
  }
  $procs | Wait-Process
  $listas | Remove-Item -ErrorAction SilentlyContinue
  Write-Host ("Audio convertido en {0:N0} s" -f ((Get-Date) - $t0).TotalSeconds)
}

# ---------- Resumen ----------
$faltan = @($esperados | Where-Object { -not (Test-Path $_) })
if ($faltan.Count) { Write-Warning "$($faltan.Count) audios no se pudieron convertir" }
$tam = { param($d) (Get-ChildItem $d -Recurse -File | Measure-Object Length -Sum).Sum / 1MB }
Write-Host ("Listo. Letra: {0:N0} MB · Musica: {1:N0} MB · Total: {2:N0} MB" -f (& $tam (Join-Path $Destino 'Letra')),
  (& $tam (Join-Path $Destino 'Musica')), (& $tam $Destino))
