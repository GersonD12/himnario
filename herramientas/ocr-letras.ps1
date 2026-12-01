<#
  Extrae el texto de las diapositivas (JPG) con el OCR que trae Windows 10/11 (español).
  Uso:  powershell -File ocr-letras.ps1 -Carpeta "<carpeta de himnos>" -Salida letras-ocr.json [-Desde 1 -Hasta 614] [-Escala 2]
  Salida: JSON { "245": [ [ {t, x, y, h}, ... ], ... ] }  (una lista de líneas por diapositiva).
  Solo lee las imágenes; no modifica nada.
#>
param(
  [Parameter(Mandatory)][string]$Carpeta,
  [Parameter(Mandatory)][string]$Salida,
  [int]$Desde = 1,
  [int]$Hasta = 9999,
  [double]$Escala = 2,
  [string]$Idioma = 'es-MX',
  # Archivo con diapositivas a releer («245:3» por renglón; 0 = portada). Las demás quedan en null.
  [string]$Solo,
  # Pasa la imagen a gris con más contraste antes de leerla (ayuda con fondos cargados).
  [switch]$Contraste
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
[void][Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
[void][Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
[void][Windows.Globalization.Language, Windows.Globalization, ContentType = WindowsRuntime]

$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Esperar($op, [type]$tipo) {
  $t = $asTask.MakeGenericMethod($tipo).Invoke($null, @($op))
  $t.Wait(-1) | Out-Null
  $t.Result
}

$motor = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new($Idioma))
if (-not $motor) { throw "No hay OCR de Windows para $Idioma" }

Add-Type -AssemblyName System.Drawing
$tmpContraste = Join-Path ([IO.Path]::GetTempPath()) ("ocr-contraste-$PID.png")
function Con-Contraste([string]$ruta) {
  # Gris con contraste x1.8 (matriz de color), guardado como PNG temporal.
  $c = 1.8; $t = 0.5 - 0.5 * $c
  $m = New-Object System.Drawing.Imaging.ColorMatrix
  foreach ($i in 0..2) { $w = @(0.299, 0.587, 0.114)[$i]; foreach ($j in 0..2) { $m.Item($i, $j) = [single]($c * $w) } }
  foreach ($j in 0..2) { $m.Item(4, $j) = [single]$t }
  $m.Item(3, 3) = 1; $m.Item(4, 4) = 1
  $at = New-Object System.Drawing.Imaging.ImageAttributes
  $at.SetColorMatrix($m)
  $img = [System.Drawing.Image]::FromFile($ruta)
  $bmp = New-Object System.Drawing.Bitmap $img.Width, $img.Height
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.DrawImage($img, (New-Object System.Drawing.Rectangle 0, 0, $img.Width, $img.Height), 0, 0, $img.Width, $img.Height, [System.Drawing.GraphicsUnit]::Pixel, $at)
  $g.Dispose(); $img.Dispose()
  $bmp.Save($tmpContraste, [System.Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
  $tmpContraste
}

$soloDe = $null
if ($Solo) {
  $soloDe = @{}
  foreach ($x in Get-Content $Solo) { if ($x -match '^(\d+):(\d+)$') { $soloDe["$([int]$Matches[1]):$([int]$Matches[2])"] = 1 } }
}

function Leer-Imagen([string]$ruta) {
  if ($Contraste) { $ruta = Con-Contraste $ruta }
  $f = Esperar ([Windows.Storage.StorageFile]::GetFileFromPathAsync($ruta)) ([Windows.Storage.StorageFile])
  $s = Esperar ($f.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  try {
    $dec = Esperar ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($s)) ([Windows.Graphics.Imaging.BitmapDecoder])
    $tr = [Windows.Graphics.Imaging.BitmapTransform]::new()
    $tr.ScaledWidth = [uint32]($dec.PixelWidth * $Escala)
    $tr.ScaledHeight = [uint32]($dec.PixelHeight * $Escala)
    $tr.InterpolationMode = [Windows.Graphics.Imaging.BitmapInterpolationMode]::Fant
    $bmp = Esperar ($dec.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8,
      [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied, $tr,
      [Windows.Graphics.Imaging.ExifOrientationMode]::IgnoreExifOrientation,
      [Windows.Graphics.Imaging.ColorManagementMode]::DoNotColorManage)) ([Windows.Graphics.Imaging.SoftwareBitmap])
    $r = Esperar ($motor.RecognizeAsync($bmp)) ([Windows.Media.Ocr.OcrResult])
    $bmp.Dispose()
    foreach ($l in $r.Lines) {
      $ws = @($l.Words)
      $x = ($ws | ForEach-Object { $_.BoundingRect.X } | Measure-Object -Minimum).Minimum
      $y = ($ws | ForEach-Object { $_.BoundingRect.Y } | Measure-Object -Minimum).Minimum
      $h = ($ws | ForEach-Object { $_.BoundingRect.Height } | Measure-Object -Maximum).Maximum
      [ordered]@{ t = $l.Text; x = [math]::Round($x / $Escala); y = [math]::Round($y / $Escala); h = [math]::Round($h / $Escala, 1) }
    }
  } finally { $s.Dispose() }
}

$raiz = $Carpeta
if (-not (Test-Path (Join-Path $raiz 'Letra'))) {
  $sub = Get-ChildItem $raiz -Directory | Where-Object { Test-Path (Join-Path $_.FullName 'Letra') } | Select-Object -First 1
  if (-not $sub) { throw "No encuentro la carpeta Letra en $Carpeta" }
  $raiz = $sub.FullName
}
$res = [ordered]@{}
$dirs = Get-ChildItem (Join-Path $raiz 'Letra') -Directory | Where-Object { $_.Name -match '^(\d+)' } |
  Where-Object { $n = [int]($_.Name -replace '^(\d+).*', '$1'); $n -ge $Desde -and $n -le $Hasta } | Sort-Object Name
$i = 0
foreach ($d in $dirs) {
  $i++
  $n = [string][int]($d.Name -replace '^(\d+).*', '$1')
  if ($soloDe -and -not ($soloDe.Keys | Where-Object { $_.StartsWith("${n}:") })) { continue }
  $diaps = @()
  $k = 0
  foreach ($img in (Get-ChildItem $d.FullName -Filter *.jpg | Where-Object { $_.Name -match '^\d+\.jpg$' } | Sort-Object { [int]($_.BaseName) })) {
    if ($soloDe -and -not $soloDe.ContainsKey("${n}:$k")) { $diaps += , $null }
    else { $diaps += , @(Leer-Imagen $img.FullName) }
    $k++
  }
  $res[$n] = $diaps
  if ($i % 20 -eq 0) { Write-Host "$i/$($dirs.Count) himnos" }
}
$json = $res | ConvertTo-Json -Depth 6 -Compress
[IO.File]::WriteAllText($Salida, $json, (New-Object Text.UTF8Encoding $false))
Write-Host "Listo: $($dirs.Count) himnos -> $Salida"
