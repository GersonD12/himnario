<#
  Rehace en alta resolución (2048x1536) las 3 diapositivas del himno 614 «Amenes», que solo existen
  a 1024x768 y con el diseño viejo. El fondo es idéntico en las 3: la mediana de las tres quita el texto.
  Luego se amplía el fondo x2 y se vuelve a escribir el texto, nítido, con la tipografía Fontana.

  Uso: powershell -File rehacer-614.ps1 -Origen "<...>\Letra\614 - Amenes" -Fuentes "<carpeta con fontana*.ttf>" -Salida "<carpeta>"
  Deja 01.png (portada) y 02.png (toda la letra) en -Salida: el usuario quiere solo dos diapositivas.
#>
param(
  [Parameter(Mandatory)][string]$Origen,
  [Parameter(Mandatory)][string]$Fuentes,
  [Parameter(Mandatory)][string]$Salida,
  [switch]$Comparar   # además guarda la original ampliada encima, para calibrar
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
public static class Fondo614 {
  static byte[] Leer(Bitmap b, out int stride) {
    var d = b.LockBits(new Rectangle(0, 0, b.Width, b.Height), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
    stride = d.Stride; var a = new byte[d.Stride * b.Height];
    Marshal.Copy(d.Scan0, a, 0, a.Length); b.UnlockBits(d); return a;
  }
  static int Lum(byte[] p, int i) { return (p[i] * 11 + p[i + 1] * 59 + p[i + 2] * 30) / 100; }
  // Máscara de texto de una imagen: píxeles oscuros (texto negro) o muy claros (pie blanco)
  // dentro de las zonas dadas, agrandada `margen` px para cubrir el borde suavizado.
  static bool[] Mascara(byte[] p, int s, int w, int h, int[][] zonas, int oscuro, int claro, int margen) {
    var m = new bool[w * h];
    foreach (var z in zonas)
      for (int y = Math.Max(0, z[1]); y < Math.Min(h, z[3]); y++)
        for (int x = Math.Max(0, z[0]); x < Math.Min(w, z[2]); x++) {
          int l = Lum(p, y * s + x * 3);
          // z[4]: 0 = busca texto oscuro, 1 = busca texto claro.
          if (z[4] == 0 ? l >= oscuro : l <= claro) continue;
          for (int dy = -margen; dy <= margen; dy++) for (int dx = -margen; dx <= margen; dx++) {
            int yy = y + dy, xx = x + dx;
            if (yy >= 0 && yy < h && xx >= 0 && xx < w) m[yy * w + xx] = true;
          }
        }
    return m;
  }
  // Fondo sin texto: en cada píxel, promedio de las imágenes que no tienen texto ahí.
  // Donde las 3 tienen texto, copia la textura limpia que está `desplazar` px a la derecha.
  public static Bitmap Mediana(Bitmap a, Bitmap b, Bitmap c, int[][] zonas, int oscuro, int claro, int desplazar) {
    int w = a.Width, h = a.Height, s;
    var p = new[] { Leer(a, out s), Leer(b, out s), Leer(c, out s) };
    var m = new bool[3][];
    for (int n = 0; n < 3; n++) m[n] = Mascara(p[n], s, w, h, zonas, oscuro, claro, 4);
    var o = new byte[p[0].Length]; var falta = new bool[w * h];
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) {
      int i = y * s + x * 3, q = y * w + x;
      int cuantos = 0; int r0 = 0, r1 = 0, r2 = 0;
      for (int n = 0; n < 3; n++) if (!m[n][q]) { cuantos++; r0 += p[n][i]; r1 += p[n][i + 1]; r2 += p[n][i + 2]; }
      if (cuantos == 0) { falta[q] = true; continue; }
      if (cuantos == 3) {
        // Mediana (quita el ruido de compresión mejor que el promedio).
        for (int k = 0; k < 3; k++) {
          int u = p[0][i + k], v = p[1][i + k], z = p[2][i + k];
          o[i + k] = (byte)Math.Max(Math.Min(u, v), Math.Min(Math.Max(u, v), z));
        }
      } else { o[i] = (byte)(r0 / cuantos); o[i + 1] = (byte)(r1 / cuantos); o[i + 2] = (byte)(r2 / cuantos); }
    }
    for (int y = 0; y < h; y++) for (int x = 0; x < w; x++) if (falta[y * w + x]) {
      int xx = Math.Min(w - 1, x + desplazar);
      int i = y * s + x * 3, j = y * s + xx * 3;
      o[i] = o[j]; o[i + 1] = o[j + 1]; o[i + 2] = o[j + 2];
    }
    var r = new Bitmap(w, h, PixelFormat.Format24bppRgb);
    var d = r.LockBits(new Rectangle(0, 0, w, h), ImageLockMode.WriteOnly, PixelFormat.Format24bppRgb);
    Marshal.Copy(o, 0, d.Scan0, o.Length); r.UnlockBits(d); return r;
  }
}
'@

New-Item -ItemType Directory -Force $Salida | Out-Null
$img = 1..3 | ForEach-Object { [Drawing.Bitmap]::FromFile((Join-Path $Origen ('{0:00}.jpg' -f $_))) }
# Zonas con texto (x1, y1, x2, y2, 0 = oscuro / 1 = claro), en píxeles de la original.
# El ícono ♪| del pie (x < 128) está en las 3 y se conserva.
$zonas = [int[][]]@(
  [int[]]@(170, 130, 720, 410, 0),   # letra y título
  [int[]]@(128, 670, 360, 720, 1),   # pie: «Salmo 72:19»
  [int[]]@(840, 620, 990, 720, 1)    # logo de la editorial
)
$fondo = [Fondo614]::Mediana($img[0], $img[1], $img[2], $zonas, 85, 238, 300)
$fondo.Save((Join-Path $Salida 'fondo-1024.png'), [Drawing.Imaging.ImageFormat]::Png)

$W = 2048; $H = 1536; $k = 2.0
$pfc = New-Object Drawing.Text.PrivateFontCollection
foreach ($f in 'fontananegra-webfont.ttf', 'fontanatitulo-webfont.ttf', 'fontanatextokern-webfont.ttf') { $pfc.AddFontFile((Join-Path $Fuentes $f)) }
function Fam($nombre) { $pfc.Families | Where-Object { $_.Name -like "*$nombre*" } | Select-Object -First 1 }
$famNegra = Fam 'negra'; $famTitulo = Fam 'titulo'; $famTexto = Fam 'texto'
if (-not $famNegra) { $famNegra = $pfc.Families[0] }
if (-not $famTitulo) { $famTitulo = $famNegra }
if (-not $famTexto) { $famTexto = $famNegra }
Write-Host ("Fuentes: " + (($pfc.Families | ForEach-Object Name) -join ', '))

$tinta = [Drawing.Color]::FromArgb(255, 18, 14, 10)
$blanco = [Drawing.Color]::FromArgb(235, 255, 255, 255)
function Nuevo-Lienzo {
  $b = New-Object Drawing.Bitmap $W, $H, ([Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [Drawing.Graphics]::FromImage($b)
  $g.InterpolationMode = 'HighQualityBicubic'; $g.PixelOffsetMode = 'HighQuality'; $g.SmoothingMode = 'AntiAlias'
  $g.TextRenderingHint = 'AntiAliasGridFit'
  $g.DrawImage($fondo, 0, 0, $W, $H)
  return @($b, $g)
}
$fmt = [Drawing.StringFormat]::GenericTypographic
$medidor = [Drawing.Graphics]::FromImage((New-Object Drawing.Bitmap 8, 8))
# Tamaño (px de la original) para que `s` mida `ancho` px, como en la diapositiva original.
function Tam-Para($s, $fam, $ancho) {
  $f = New-Object Drawing.Font $fam, 100, ([Drawing.FontStyle]::Regular), ([Drawing.GraphicsUnit]::Pixel)
  $w = $medidor.MeasureString($s, $f, 100000, $fmt).Width; $f.Dispose()
  return 100 * $ancho / $w
}
# Dibuja `s` con la línea base en `base` (px de la original). Devuelve el ancho (px de la original).
function Texto($g, $s, $fam, $tam, $color, $x, $base) {
  $f = New-Object Drawing.Font $fam, ([single]($tam * $k)), ([Drawing.FontStyle]::Regular), ([Drawing.GraphicsUnit]::Pixel)
  $asc = $f.Size * $fam.GetCellAscent('Regular') / $fam.GetEmHeight('Regular')
  $br = New-Object Drawing.SolidBrush $color
  $g.DrawString($s, $f, $br, [single]($x * $k), [single]($base * $k - $asc), $fmt)
  $ancho = $g.MeasureString($s, $f, 100000, $fmt).Width / $k
  $f.Dispose(); $br.Dispose(); return $ancho
}

# Medidas tomadas de las diapositivas originales (px a 1024x768); todo se multiplica por 2.
$tamLetra = Tam-Para 'Amen, Amen, Amen.' $famNegra 471
$tamTitulo = Tam-Para 'Amenes' $famNegra 282
$tamPie = Tam-Para 'Salmo 72:19' $famTexto 175
$T = @{ xLetra = 184; base1 = 184; paso = 66.5; xNum = 196; baseTitulo = 254; xPie = 137; basePie = 697 }

# 01: portada
$b, $g = Nuevo-Lienzo
Texto $g '614' $famTitulo $tamTitulo $tinta $T.xNum $T.baseTitulo | Out-Null
$xs = 322   # separador vertical, como en la original
$pen = New-Object Drawing.Pen $tinta, ([single](1.2 * $k))
$g.DrawLine($pen, [single]($xs * $k), [single](($T.baseTitulo - 58) * $k), [single]($xs * $k), [single](($T.baseTitulo + 14) * $k))
Texto $g 'Amenes' $famNegra $tamTitulo $tinta 338 $T.baseTitulo | Out-Null
Texto $g 'Salmo 72:19' $famTexto $tamPie $blanco $T.xPie $T.basePie | Out-Null
$g.Dispose(); $b.Save((Join-Path $Salida '01.png'), [Drawing.Imaging.ImageFormat]::Png); $b.Dispose()

# 02: toda la letra en una sola diapositiva (el 614 no tiene cantado; la app pasa a ella a los 3 s).
$letra = @('Amen.', 'Amen.', 'Amen.', 'Amen, Amen, Amen.')   # así lo pidió el usuario
$b, $g = Nuevo-Lienzo
$y = $T.base1
foreach ($l in $letra) { Texto $g $l $famNegra $tamLetra $tinta $T.xLetra $y | Out-Null; $y += $T.paso }
# Logo de la editorial abajo a la derecha, tomado de la original (ampliado).
$r = New-Object Drawing.Rectangle 860, 640, 100, 60
$dst = New-Object Drawing.Rectangle ([int](860 * $k)), ([int](640 * $k)), ([int](100 * $k)), ([int](60 * $k))
$g.DrawImage($img[2], $dst, $r, [Drawing.GraphicsUnit]::Pixel)
$g.Dispose(); $b.Save((Join-Path $Salida '02.png'), [Drawing.Imaging.ImageFormat]::Png); $b.Dispose()

if ($Comparar) {
  for ($i = 1; $i -le 2; $i++) {
    $nueva = [Drawing.Bitmap]::FromFile((Join-Path $Salida ('{0:00}.png' -f $i)))
    $g = [Drawing.Graphics]::FromImage($nueva)
    $ia = New-Object Drawing.Imaging.ImageAttributes
    $cm = New-Object Drawing.Imaging.ColorMatrix; $cm.Matrix33 = 0.45; $ia.SetColorMatrix($cm)
    $dst = New-Object Drawing.Rectangle 0, 0, $W, $H
    $g.DrawImage($img[$i - 1], $dst, 0, 0, 1024, 768, [Drawing.GraphicsUnit]::Pixel, $ia)
    $g.Dispose(); $nueva.Save((Join-Path $Salida ('comparar-{0:00}.png' -f $i))); $nueva.Dispose()
  }
}
$img | ForEach-Object Dispose; $fondo.Dispose()
Write-Host "Listo: $Salida"
