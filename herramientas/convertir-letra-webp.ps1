<#
  Convierte las diapositivas de letra a WebP (mucho más livianas que JPG a igual nitidez).
  Toma cada diapositiva de -Hd (imágenes de mayor resolución) y, si allí no existe, de -Respaldo.
  Solo se convierten las diapositivas con nombre NN.jpg (las variantes como 12-1.jpg se ignoran,
  porque desfasarían los tiempos y la letra generada).

  Uso:
    powershell -File convertir-letra-webp.ps1 -Hd "<...>\Letra" -Respaldo "<...>\Letra" -Destino "<...>\contenido-app\Letra" [-Calidad 75]
  Si -Destino ya existe, se reemplaza al terminar (se escribe primero en <Destino>.nuevo).
#>
param(
  [string]$Hd,
  [string]$Respaldo,
  [string]$Destino,
  [int]$Calidad = 75,
  [int]$Hilos = 0,
  [string]$Lista   # uso interno (modo trabajador)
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
    $origen, $salida = $linea -split "`t"
    & $ff -hide_banner -loglevel error -y -i $origen -c:v libwebp -quality $Calidad -preset text -map_metadata -1 $salida
    if ($LASTEXITCODE -ne 0) { Write-Warning "Falló: $origen" }
  }
  exit 0
}

if (-not ($Hd -and $Respaldo -and $Destino)) { throw 'Faltan -Hd, -Respaldo o -Destino.' }
$Destino = [IO.Path]::GetFullPath($Destino)
$nuevo = "$Destino.nuevo"
if (Test-Path $nuevo) { Remove-Item -Recurse -Force $nuevo }

# ---------- Qué convertir ----------
$trabajo = New-Object System.Collections.Generic.List[string]
$deHd = 0; $deRespaldo = 0; $ignoradas = New-Object System.Collections.Generic.List[string]
$carpetas = @{}
foreach ($base in @($Respaldo, $Hd)) {
  Get-ChildItem $base -Directory | Where-Object { $_.Name -match '^\d+' } | ForEach-Object { $carpetas[$_.Name] = 1 }
}
foreach ($nombre in ($carpetas.Keys | Sort-Object)) {
  $dHd = Join-Path $Hd $nombre; $dRe = Join-Path $Respaldo $nombre
  $diapos = @{}
  foreach ($d in @($dRe, $dHd)) {
    if (-not (Test-Path $d)) { continue }
    Get-ChildItem $d -File | ForEach-Object {
      if ($_.Name -match '^\d+\.jpe?g$') { $diapos[$_.BaseName] = 1 }
      elseif ($_.Extension -match '^\.(jpe?g|png|webp)$' -and $d -eq $dHd) { $ignoradas.Add("$nombre\$($_.Name)") }
    }
  }
  $dirSalida = Join-Path $nuevo $nombre
  New-Item -ItemType Directory -Force $dirSalida | Out-Null
  foreach ($b in $diapos.Keys) {
    $orig = Get-ChildItem $dHd -File -ErrorAction SilentlyContinue | Where-Object { $_.BaseName -eq $b -and $_.Name -match '\.jpe?g$' } | Select-Object -First 1
    if ($orig) { $deHd++ } else {
      $orig = Get-ChildItem $dRe -File | Where-Object { $_.BaseName -eq $b -and $_.Name -match '\.jpe?g$' } | Select-Object -First 1
      $deRespaldo++
    }
    $trabajo.Add("$($orig.FullName)`t$(Join-Path $dirSalida "$b.webp")")
  }
}
Write-Host ("Diapositivas: {0} ({1} en alta resolución, {2} del respaldo). Ignoradas: {3}" -f $trabajo.Count, $deHd, $deRespaldo, ($ignoradas -join ', '))

# ---------- Convertir en paralelo ----------
if ($Hilos -le 0) { $Hilos = [Math]::Max(2, [Environment]::ProcessorCount) }
$tmp = Join-Path ([IO.Path]::GetTempPath()) "webp-$PID"
New-Item -ItemType Directory -Force $tmp | Out-Null
$utf8 = New-Object System.Text.UTF8Encoding($false)
$procs = for ($i = 0; $i -lt $Hilos; $i++) {
  $parte = for ($j = $i; $j -lt $trabajo.Count; $j += $Hilos) { $trabajo[$j] }
  if (-not $parte) { continue }
  $f = Join-Path $tmp "lista-$i.txt"
  [IO.File]::WriteAllLines($f, [string[]]$parte, $utf8)
  Start-Process powershell -WindowStyle Hidden -PassThru -ArgumentList @(
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', "`"$($MyInvocation.MyCommand.Path)`"", '-Lista', "`"$f`"", '-Calidad', $Calidad)
}
$t0 = Get-Date
$procs | Wait-Process
Remove-Item -Recurse -Force $tmp

# ---------- Verificar y reemplazar ----------
$hechas = (Get-ChildItem $nuevo -Recurse -File -Filter *.webp | Where-Object Length -gt 0).Count
if ($hechas -ne $trabajo.Count) { throw "Se convirtieron $hechas de $($trabajo.Count). No se reemplaza $Destino; revise $nuevo." }
if (Test-Path $Destino) { Remove-Item -Recurse -Force $Destino }
Move-Item $nuevo $Destino
$mb = (Get-ChildItem $Destino -Recurse -File | Measure-Object Length -Sum).Sum / 1MB
Write-Host ("Listo en {0:N0} s: {1} diapositivas, {2:N0} MB en {3}" -f ((Get-Date) - $t0).TotalSeconds, $hechas, $mb, $Destino)
