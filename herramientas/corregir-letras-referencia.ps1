<#
  Corrige letras.json (texto sacado por OCR) usando un texto de referencia de los mismos himnos,
  sin tocar la división en diapositivas ni los saltos de línea del OCR.

  Referencia: archivo con una línea por himno:  numero<TAB>{"t": titulo, "x": letra}
  (estrofas separadas por línea en blanco; una estrofa puede empezar con "Coro\n").

  Cada diapositiva se alinea palabra por palabra contra la letra de referencia completa
  (alineación semiglobal), así los coros repetidos en varias diapositivas encuentran su coro.
  La alineación entiende palabras pegadas por el OCR («máshumildescon» = «más humildes con»)
  y palabras partidas («Alab emos» = «Alabemos»).
  - Las palabras alineadas toman la forma de la referencia (ortografía, tildes, puntuación).
  - Las que el OCR no vio se insertan en la misma línea.
  - El texto de la referencia manda: las palabras del OCR que no están en ella se quitan.
  - Lo que el OCR no vio en el borde de una diapositiva se completa con la referencia.
  - Las diapositivas ilegibles se rellenan con el tramo de la referencia que queda entre sus vecinas
    (o, si es un coro repetido, con el de otra diapositiva con la misma etiqueta).
  - La referencia de la app no trae comillas: se conservan las del OCR, con su puntuación.
  - Si una diapositiva no se parece lo suficiente a la referencia, se deja como estaba.

  Uso:
    powershell -File corregir-letras-referencia.ps1 -Letras "<carpeta>\letras.json" -Referencia hb_2009.txt `
      -Salida "<carpeta>\letras.json" -Informe revision-letras.txt [-SoloInforme]
  Si -Salida es el mismo archivo que -Letras, antes se guarda una copia como letras.ocr.json.
#>
param(
  [Parameter(Mandatory)][string]$Letras,
  [Parameter(Mandatory)][string]$Referencia,
  [string]$Salida,
  [Parameter(Mandatory)][string]$Informe,
  [double]$CalidadMinima = 0.5,
  [switch]$SoloInforme,
  # Diapositivas transcritas a mano mirando las imágenes: ganan a todo lo demás.
  [string]$Manual = (Join-Path $PSScriptRoot 'correcciones-manuales.json')
)
$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;

public static class Alineador {
    public static string Norm(string s) {
        string d = s.ToLowerInvariant().Normalize(NormalizationForm.FormD);
        var sb = new StringBuilder();
        foreach (char c in d) {
            if (CharUnicodeInfo.GetUnicodeCategory(c) == UnicodeCategory.NonSpacingMark) continue;
            if (char.IsLetterOrDigit(c)) sb.Append(c);
        }
        return sb.ToString();
    }
    static int Lev(string a, string b) {
        int[] p = new int[b.Length + 1], q = new int[b.Length + 1];
        for (int j = 0; j <= b.Length; j++) p[j] = j;
        for (int i = 1; i <= a.Length; i++) {
            q[0] = i;
            for (int j = 1; j <= b.Length; j++) {
                int c = a[i - 1] == b[j - 1] ? 0 : 1;
                q[j] = Math.Min(Math.Min(q[j - 1] + 1, p[j] + 1), p[j - 1] + c);
            }
            var t = p; p = q; q = t;
        }
        return p[b.Length];
    }
    public static double Sim(string na, string nb) {
        if (na.Length == 0 && nb.Length == 0) return 1.0;
        if (na.Length == 0 || nb.Length == 0) return 0.0;
        if (na == nb) return 1.0;
        return 1.0 - (double)Lev(na, nb) / Math.Max(na.Length, nb.Length);
    }

    // Cada paso consume Oc palabras del OCR (desde O) y Rc de la referencia (desde R).
    // Op: 'M' igual, 'S' sustituida/unida/separada, 'D' sobrante del OCR, 'I' falta en el OCR.
    public class Res {
        public char[] Op; public int[] O; public int[] Oc; public int[] R; public int[] Rc; public double[] S;
        public double Calidad;
    }

    const int MAXR = 4, MAXO = 3;
    // Quitar una palabra del OCR cuesta más que insertar una de la referencia: ante la duda, se conserva.
    // Unir/separar palabras solo si el resultado es casi idéntico (si no, «EI mundo» se volvía «mundo»).
    const double GAP_O = 1.0, GAP_R = 0.7, KSUB = 1.6, KMULTI = 0.3, SIM_MULTI = 0.9;

    public static Res Alinear(string[] ocr, string[] refe) {
        int n = ocr.Length, m = refe.Length;
        string[] no = new string[n], nr = new string[m];
        for (int i = 0; i < n; i++) no[i] = Norm(ocr[i]);
        for (int j = 0; j < m; j++) nr[j] = Norm(refe[j]);
        double[,] D = new double[n + 1, m + 1];
        int[,] B = new int[n + 1, m + 1];      // codigo: oc*10 + rc  (oc,rc en 0..4)
        double[,] SM = new double[n + 1, m + 1];
        for (int j = 0; j <= m; j++) D[0, j] = 0;
        for (int i = 1; i <= n; i++) { D[i, 0] = i * GAP_O; B[i, 0] = 10; }
        for (int i = 1; i <= n; i++) {
            for (int j = 1; j <= m; j++) {
                double s1 = Sim(no[i - 1], nr[j - 1]);
                double best = D[i - 1, j - 1] + KSUB * (1 - s1); int b = 11; double bs = s1;
                double v = D[i - 1, j] + GAP_O; if (v < best) { best = v; b = 10; bs = 0; }
                v = D[i, j - 1] + GAP_R; if (v < best) { best = v; b = 1; bs = 0; }
                // Una palabra del OCR = varias de la referencia (pegadas).
                string cat = nr[j - 1];
                for (int k = 2; k <= MAXR && j - k >= 0; k++) {
                    cat = nr[j - k] + cat;
                    double s = Sim(no[i - 1], cat);
                    if (s < SIM_MULTI) continue;
                    v = D[i - 1, j - k] + KSUB * (1 - s) + KMULTI * (k - 1);
                    if (v < best) { best = v; b = 10 + k; bs = s; }
                }
                // Varias del OCR = una de la referencia (partida).
                cat = no[i - 1];
                for (int k = 2; k <= MAXO && i - k >= 0; k++) {
                    cat = no[i - k] + cat;
                    double s = Sim(cat, nr[j - 1]);
                    if (s < SIM_MULTI) continue;
                    v = D[i - k, j - 1] + KSUB * (1 - s) + KMULTI * (k - 1);
                    if (v < best) { best = v; b = k * 10 + 1; bs = s; }
                }
                D[i, j] = best; B[i, j] = b; SM[i, j] = bs;
            }
        }
        int bj = 0; double bc = double.MaxValue;
        for (int j = 0; j <= m; j++) if (D[n, j] < bc) { bc = D[n, j]; bj = j; }
        var op = new List<char>(); var oi = new List<int>(); var oc = new List<int>();
        var ri = new List<int>(); var rc = new List<int>(); var ss = new List<double>();
        int x = n, y = bj; double buenas = 0;
        while (x > 0) {
            int b = B[x, y], co = b / 10, cr = b % 10;
            char o;
            if (co == 0) o = 'I';
            else if (cr == 0) o = 'D';
            else if (co == 1 && cr == 1 && ocr[x - 1] == refe[y - 1]) o = 'M';
            else o = 'S';
            op.Add(o); oi.Add(co > 0 ? x - co : -1); oc.Add(co); ri.Add(cr > 0 ? y - cr : -1); rc.Add(cr); ss.Add(SM[x, y]);
            if (co > 0 && cr > 0 && SM[x, y] >= 0.75) buenas += co;
            x -= co; y -= cr;
        }
        op.Reverse(); oi.Reverse(); oc.Reverse(); ri.Reverse(); rc.Reverse(); ss.Reverse();
        var r = new Res();
        r.Op = op.ToArray(); r.O = oi.ToArray(); r.Oc = oc.ToArray(); r.R = ri.ToArray(); r.Rc = rc.ToArray(); r.S = ss.ToArray();
        r.Calidad = n == 0 ? 1.0 : buenas / n;
        return r;
    }
}
'@

# ---------- Referencia ----------
$ref = @{}
$vocGlobal = New-Object System.Collections.Generic.HashSet[string]
foreach ($linea in [IO.File]::ReadAllLines($Referencia, $utf8)) {
  if (-not $linea) { continue }
  $p = $linea.Split("`t", 2)
  $o = $p[1] | ConvertFrom-Json
  $tok = New-Object System.Collections.Generic.List[string]
  $estrofa = New-Object System.Collections.Generic.List[int]
  $coros = New-Object System.Collections.Generic.HashSet[int]
  $k = 0
  # La app marca el coro con una línea «Coro» (a veces «Coro:» o a mitad de estrofa). Esa marca solo sirve
  # para saber qué estrofa es el coro: no es letra cantada. La etiqueta «Coro» de las diapositivas no se toca.
  $x = $o.x -creplace '(^|\n)[ \t]*Coro(:[ \t]*\n?|[ \t]*\n)', "`n`nCoro`n"
  foreach ($par in ($x -split '\n\s*\n')) {
    $t = $par.Trim()
    if (-not $t) { continue }
    if ($t -cmatch '^Coro\s*\n') { [void]$coros.Add($k); $t = $t -creplace '^Coro\s*\n', '' }
    # La referencia también trae palabras pegadas tras puntuación («pecador!Tal»).
    $t = $t -creplace '([!?.;:,»])(\p{Lu}|¡|¿)', '$1 $2'
    foreach ($w in ($t -split '\s+')) { if ($w) { $tok.Add($w); $estrofa.Add($k); [void]$vocGlobal.Add([Alineador]::Norm($w)) } }
    $k++
  }
  $ref[[int]$p[0]] = @{ tok = $tok.ToArray(); est = $estrofa.ToArray(); coros = $coros; titulo = $o.t }
}

# ---------- Utilidades ----------
# Reparte palabras en n líneas de largo parecido a las del OCR, cortando de preferencia tras puntuación.
function Repartir-Lineas([string[]]$pal, [int[]]$largos) {
  $n = [Math]::Max(1, [Math]::Min($largos.Count, $pal.Count))
  if ($n -le 1) { return , @($pal -join ' ') }
  $tot = 0; foreach ($x in $largos[0..($n - 1)]) { $tot += [Math]::Max(1, $x) }
  $metas = @(); $acc = 0; for ($i = 0; $i -lt $n - 1; $i++) { $acc += [Math]::Max(1, $largos[$i]); $metas += $acc / $tot }
  $totPal = 0; foreach ($w in $pal) { $totPal += $w.Length + 1 }
  $cortes = @(); $acc = 0; $m = 0
  for ($i = 0; $i -lt $pal.Count - 1 -and $m -lt $metas.Count; $i++) {
    $acc += $pal[$i].Length + 1
    if ($acc / $totPal -ge $metas[$m]) {
      $c = $i
      for ($k = $i; $k -le [Math]::Min($i + 2, $pal.Count - 2); $k++) { if ($pal[$k] -match '[.,;:!?]"?$') { $c = $k; break } }
      if ($cortes.Count -eq 0 -or $c -gt $cortes[-1]) { $cortes += $c }
      $m++
    }
  }
  $res = @(); $ini = 0
  foreach ($c in $cortes) { $res += ($pal[$ini..$c] -join ' '); $ini = $c + 1 }
  if ($ini -le $pal.Count - 1) { $res += ($pal[$ini..($pal.Count - 1)] -join ' ') }
  return , $res
}
function Corto([string]$t) { if ($t.Length -gt 70) { $t.Substring(0, 67) + '…' } else { $t } }

# ---------- Letras del OCR ----------
$json = [IO.File]::ReadAllText($Letras, $utf8) | ConvertFrom-Json
$inf = New-Object System.Collections.Generic.List[string]
$tot = @{ himnos = 0; corregidos = 0; diapos = 0; diaposRellenas = 0; diaposSinArreglo = 0; cambios = 0; sinRef = @(); etiquetas = 0; huecos = 0; manuales = 0 }
$datosManual = $null   # (PowerShell no distingue mayúsculas: no llamarla $manual, pisaría el parámetro)
if ($Manual -and (Test-Path $Manual)) { $datosManual = [IO.File]::ReadAllText($Manual, $utf8) | ConvertFrom-Json }

foreach ($prop in $json.himnos.PSObject.Properties) {
  $num = [int]$prop.Name; $h = $prop.Value; $tot.himnos++
  $man = $null; if ($datosManual) { $man = $datosManual.himnos.PSObject.Properties[$prop.Name] }
  if (-not $ref.ContainsKey($num) -and -not $man) { $tot.sinRef += $num; continue }
  if (-not $ref.ContainsKey($num)) { $ref[$num] = @{ tok = [string[]]@(); est = [int[]]@(); coros = (New-Object System.Collections.Generic.HashSet[int]); titulo = '' } }
  $R = $ref[$num]; $M = $R.tok.Length
  $cambiosH = New-Object System.Collections.Generic.List[string]
  $avisos = New-Object System.Collections.Generic.List[string]

  # 1) Alinear cada diapositiva con la letra de la app.
  $info = New-Object System.Collections.Generic.List[object]
  for ($s = 1; $s -lt $h.d.Count; $s++) {
    if ($man -and $man.Value.PSObject.Properties["$s"]) { continue }   # se pone a mano más abajo
    $orig = @($h.d[$s].l)
    $ocr = New-Object System.Collections.Generic.List[string]; $lin = New-Object System.Collections.Generic.List[int]
    for ($li = 0; $li -lt $orig.Count; $li++) { foreach ($w in ($orig[$li] -split '\s+')) { if ($w) { $ocr.Add($w); $lin.Add($li) } } }
    if ($ocr.Count -eq 0) { continue }
    $tot.diapos++
    $res = [Alineador]::Alinear($ocr.ToArray(), $R.tok)
    $ok = $res.Calidad -ge $CalidadMinima
    $rs = -1; $re = -1
    if ($ok) { for ($k = 0; $k -lt $res.Op.Length; $k++) { if ($res.Rc[$k] -gt 0) { if ($rs -lt 0) { $rs = $res.R[$k] }; $re = $res.R[$k] + $res.Rc[$k] - 1 } } }
    $info.Add(@{ s = $s; orig = $orig; ocr = $ocr; lin = $lin; res = $res; ok = $ok; rs = $rs; re = $re
                 pre = New-Object System.Collections.Generic.List[string]; suf = New-Object System.Collections.Generic.List[string]; relleno = $null })
  }

  # 2) Huecos: palabras de la app que NINGUNA diapositiva tiene (el OCR no vio el borde de la diapositiva,
  #    o la diapositiva entera era ilegible). Solo esas se añaden, para no repetir estrofas ni coros.
  $cub = New-Object bool[] $M
  foreach ($a in $info) {
    if (-not $a.ok) { continue }
    for ($k = 0; $k -lt $a.res.Op.Length; $k++) { for ($z = 0; $z -lt $a.res.Rc[$k]; $z++) { $cub[$a.res.R[$k] + $z] = $true } }
  }
  function Libre([int]$i, [int]$f) { if ($f -lt $i) { return $false }; for ($z = $i; $z -le $f; $z++) { if ($cub[$z]) { return $false } }; return $true }
  function Cubrir([int]$i, [int]$f) { for ($z = $i; $z -le $f; $z++) { $cub[$z] = $true } }
  # ¿El OCR de la diapositiva es basura? (si se lee bien pero no está en la app, no se rellena: es otra letra)
  function Es-Basura($a) { $reales = @($a.ocr | Where-Object { $vocGlobal.Contains([Alineador]::Norm($_)) }).Count; return ($reales / $a.ocr.Count) -lt 0.6 }

  for ($x = 0; $x -lt $info.Count; $x++) {
    $A = $info[$x]
    if (-not $A.ok) { continue }
    $malas = @(); $y = $x + 1
    while ($y -lt $info.Count -and -not $info[$y].ok) { $malas += $info[$y]; $y++ }
    $B = $null; if ($y -lt $info.Count) { $B = $info[$y] }
    $hasta = if ($B) { $B.rs } else { $M }
    $hueco = $hasta - $A.re - 1
    if ($malas.Count) {
      $basura = @($malas | Where-Object { Es-Basura $_ })
      if ($hueco -gt 0 -and $hueco -le 150 -and $basura.Count -eq $malas.Count -and (Libre ($A.re + 1) ($hasta - 1))) {
        # Repartir el hueco entre las diapositivas ilegibles según cuántas palabras tenía cada una en el OCR.
        $pesoTot = 0; foreach ($q in $malas) { $pesoTot += $q.ocr.Count }
        $ini = $A.re + 1
        for ($z = 0; $z -lt $malas.Count; $z++) {
          $cuantas = if ($z -eq $malas.Count - 1) { $hasta - $ini } else { [int][Math]::Round($hueco * $malas[$z].ocr.Count / $pesoTot) }
          if ($cuantas -gt 0) { $malas[$z].relleno = @($R.tok[$ini..($ini + $cuantas - 1)]); $malas[$z].rs = $ini; $malas[$z].re = $ini + $cuantas - 1 }
          $ini += $cuantas
        }
        Cubrir ($A.re + 1) ($hasta - 1)
      }
      continue
    }
    if ($hueco -gt 0 -and $hueco -le 15 -and (Libre ($A.re + 1) ($hasta - 1))) {
      $tramo = @($R.tok[($A.re + 1)..($hasta - 1)])
      if ($B -and $R.est[$A.re + 1] -ne $R.est[$A.re]) { foreach ($w in $tramo) { $B.pre.Add($w) } } else { foreach ($w in $tramo) { $A.suf.Add($w) } }
      Cubrir ($A.re + 1) ($hasta - 1); $tot.huecos++
    }
  }
  # Final o principio de estrofa que el OCR no vio (en coros repetidos el hueco no se ve entre vecinas).
  # Aquí sí se permite repetir palabras ya cubiertas, porque el coro se repite, pero solo hasta 6 palabras
  # y solo si otra diapositiva con la misma estrofa sí las tiene (o ninguna las tiene).
  foreach ($A in $info) {
    if (-not $A.ok -or $A.suf.Count -or $A.re + 1 -ge $M) { continue }
    if ($R.est[$A.re + 1] -ne $R.est[$A.re]) { continue }
    $sig = $info | Where-Object { $_.s -eq $A.s + 1 } | Select-Object -First 1
    if ($sig -and ($sig.rs -eq $A.re + 1 -or ($sig.pre.Count -and $sig.rs - $sig.pre.Count -eq $A.re + 1))) { continue }
    $fin = $A.re + 1; while ($fin -lt $M -and $R.est[$fin] -eq $R.est[$A.re]) { $fin++ }
    if ($fin - $A.re - 1 -gt 6) { continue }
    $otra = $info | Where-Object { $_.ok -and $_.s -ne $A.s -and $_.rs -le $A.re -and $_.re -ge $fin - 1 } | Select-Object -First 1
    $nadie = Libre ($A.re + 1) ($fin - 1)
    if ($otra -or $nadie) { foreach ($w in $R.tok[($A.re + 1)..($fin - 1)]) { $A.suf.Add($w) }; Cubrir ($A.re + 1) ($fin - 1); $tot.huecos++ }
  }
  foreach ($B in $info) {
    if (-not $B.ok -or $B.pre.Count -or $B.rs -le 0) { continue }
    if ($R.est[$B.rs - 1] -ne $R.est[$B.rs]) { continue }
    $ant = $info | Where-Object { $_.s -eq $B.s - 1 } | Select-Object -First 1
    if ($ant -and ($ant.re -eq $B.rs - 1 -or ($ant.suf.Count -and $ant.re + $ant.suf.Count -eq $B.rs - 1))) { continue }
    $ini = $B.rs - 1; while ($ini -gt 0 -and $R.est[$ini - 1] -eq $R.est[$B.rs]) { $ini-- }
    if ($B.rs - $ini -gt 6) { continue }
    $otra = $info | Where-Object { $_.ok -and $_.s -ne $B.s -and $_.rs -le $ini -and $_.re -ge $B.rs } | Select-Object -First 1
    $nadie = Libre $ini ($B.rs - 1)
    if ($otra -or $nadie) {
      $tmp = @($R.tok[$ini..($B.rs - 1)]); for ($z = $tmp.Count - 1; $z -ge 0; $z--) { $B.pre.Insert(0, $tmp[$z]) }; Cubrir $ini ($B.rs - 1); $tot.huecos++
    }
  }
  # Diapositivas ilegibles sin hueco (coro repetido): copiar la de otra diapositiva con la misma etiqueta.
  foreach ($q in ($info | Where-Object { -not $_.ok -and -not $_.relleno })) {
    if (-not (Es-Basura $q)) { continue }
    $e = "$($h.d[$q.s].e)"
    $par = $info | Where-Object { $_.s -ne $q.s -and $_.ok -and $e -and "$($h.d[$_.s].e)" -eq $e } | Select-Object -First 1
    if ($par -and $par.rs -ge 0) { $q.relleno = @($R.tok[$par.rs..$par.re]); $q.rs = $par.rs; $q.re = $par.re }
  }

  # 3) Reconstruir cada diapositiva con las palabras de la app.
  foreach ($a in $info) {
    $s = $a.s; $orig = $a.orig; $res = $a.res; $ocr = $a.ocr; $lin = $a.lin
    $votos = @{}
    if (-not $a.ok) {
      if (-not $a.relleno) {
        $tot.diaposSinArreglo++
        $avisos.Add(("d{0}: REVISAR, ilegible y sin texto de la app para rellenarla: «{1}»" -f $s, (Corto ($orig -join ' / ')))); continue
      }
      $largos = @($orig | Where-Object { "$_".Trim() } | ForEach-Object { $_.Length })
      $nuevas = Repartir-Lineas $a.relleno $largos
      $h.d[$s].l = [string[]]$nuevas
      $tot.diaposRellenas++
      $cambiosH.Add(("d{0}: diapositiva ilegible, rellenada con la app: «{1}» -> «{2}»" -f $s, (Corto ($orig -join ' / ')), (Corto ($nuevas -join ' / '))))
      for ($ri = $a.rs; $ri -le $a.re; $ri++) { $e = $R.est[$ri]; $votos[$e] = 1 + [int]$votos[$e] }
    } else {
      $lineas = @(); for ($i = 0; $i -lt $orig.Count; $i++) { $lineas += , (New-Object System.Collections.Generic.List[string]) }
      $actual = 0; foreach ($oi in $res.O) { if ($oi -ge 0) { $actual = $lin[$oi]; break } }
      # Si lo que «falta» ya está escrito en la misma diapositiva, es una repetición de la app (bis): no se duplica.
      $yaTiene = [Alineador]::Norm((@($R.tok[$a.rs..$a.re]) -join ''))
      foreach ($lado in 'pre', 'suf') {
        $lst = $a[$lado]
        if ($lst.Count -ge 4 -and $yaTiene.Contains([Alineador]::Norm(($lst -join '')))) {
          $cambiosH.Add(("d{0}: repetición de la app no añadida (la diapositiva ya la muestra): «{1}»" -f $s, ($lst -join ' '))); $lst.Clear()
        }
      }
      # Una línea entera que faltaba va como línea propia; una o pocas palabras, pegadas a la línea vecina.
      $medio = 0; foreach ($q in $orig) { $medio += "$q".Length }; $medio = [Math]::Max(20, $medio / [Math]::Max(1, $orig.Count))
      $preLineas = @()
      if ($a.pre.Count -ge 4) {
        $nl = [Math]::Max(1, [Math]::Round(($a.pre -join ' ').Length / $medio))
        $preLineas = Repartir-Lineas @($a.pre) @(1..$nl | ForEach-Object { 1 })
      } else { foreach ($w in $a.pre) { $lineas[$actual].Add($w) } }
      if ($a.pre.Count) { $cambiosH.Add(("d{0}: faltaba al principio: «{1}»" -f $s, ($a.pre -join ' '))) }
      $antes = New-Object System.Collections.Generic.List[string]; $despues = New-Object System.Collections.Generic.List[string]
      $N = $res.Op.Length
      for ($k = 0; $k -lt $N; $k++) {
        $op = $res.Op[$k]
        $palO = @(); if ($res.Oc[$k]) { $palO = @($res.O[$k]..($res.O[$k] + $res.Oc[$k] - 1) | ForEach-Object { $ocr[$_] }) }
        $palR = @(); if ($res.Rc[$k]) { $palR = @($res.R[$k]..($res.R[$k] + $res.Rc[$k] - 1) | ForEach-Object { $R.tok[$_] }) }
        if ($res.Oc[$k]) { $actual = $lin[$res.O[$k]] }
        # La app no trae comillas: se conservan las del OCR («dicen: "Este es…"»).
        if ($palO.Count -and $palR.Count) {
          if ($palO[0] -match '^[¡¿]?"[¡¿]?\p{L}' -and $palR[0] -notmatch '^[¡¿]?"') { $palR[0] = '"' + $palR[0] }
          $u0 = $palO.Count - 1; $u1 = $palR.Count - 1
          if ($palO[$u0] -match '\p{L}[.,;:!?]*"([.,;:!?]*)$' -and $palR[$u1] -notmatch '"[.,;:!?]*$') {
            # Misma posición que en el OCR: «Amén"?» -> antes de ?!.,;: ; «salvará".» o «tierra!",» -> antes de .,;:
            # La app quitó también la puntuación que iba tras la comilla («hoy",» -> «hoy»): se recupera la del OCR.
            $tras = $matches[1]
            if ($tras -and $palR[$u1] -notmatch '[.,;:!?]$') { $palR[$u1] = $palR[$u1] + '"' + $tras }
            elseif ($tras -match '[!?]') { $palR[$u1] = $palR[$u1] -replace '^(.*?)([.,;:!?]*)$', '$1"$2' }
            else { $palR[$u1] = $palR[$u1] -replace '^(.*?)([.,;:]*)$', '$1"$2' }
          }
          if ($op -eq 'S' -and ($palO -join ' ') -ceq ($palR -join ' ')) { $op = 'M' }
        }
        foreach ($w in $palR) { $lineas[$actual].Add($w) }
        if ($res.Oc[$k]) { $actual = $lin[$res.O[$k] + $res.Oc[$k] - 1] }
        if ($res.Rc[$k]) { foreach ($ri in $res.R[$k]..($res.R[$k] + $res.Rc[$k] - 1)) { $e = $R.est[$ri]; $votos[$e] = 1 + [int]$votos[$e] } }
        if ($op -ne 'M') { foreach ($w in $palO) { $antes.Add($w) }; foreach ($w in $palR) { $despues.Add($w) } }
        $fin = ($k -eq $N - 1) -or ($res.Op[$k + 1] -eq 'M')
        if ($fin -and ($antes.Count -or $despues.Count)) {
          $cambiosH.Add(("d{0}: «{1}» -> «{2}»" -f $s, ($antes -join ' '), ($despues -join ' ')))
          $antes.Clear(); $despues.Clear()
        }
      }
      $ult = $orig.Count - 1; while ($ult -gt 0 -and $lineas[$ult].Count -eq 0) { $ult-- }
      $sufLineas = @()
      if ($a.suf.Count -ge 4) {
        $nl = [Math]::Max(1, [Math]::Round(($a.suf -join ' ').Length / $medio))
        $sufLineas = Repartir-Lineas @($a.suf) @(1..$nl | ForEach-Object { 1 })
      } else { foreach ($w in $a.suf) { $lineas[$ult].Add($w) } }
      if ($a.suf.Count) { $cambiosH.Add(("d{0}: faltaba al final: «{1}»" -f $s, ($a.suf -join ' '))) }
      # Líneas del OCR que no tenían nada de la app (basura) desaparecen.
      $h.d[$s].l = [string[]](@($preLineas) + @($lineas | Where-Object { $_.Count } | ForEach-Object { $_ -join ' ' }) + @($sufLineas))
    }
    # Etiqueta de estrofa: solo se arreglan los números que no coinciden con la estrofa real.
    $e = "$($h.d[$s].e)"
    if ($e -match '^\d+$' -and $votos.Count) {
      $est = [int](($votos.GetEnumerator() | Sort-Object Value -Descending | Select-Object -First 1).Name)
      if (-not $R.coros.Contains($est)) {
        $nEst = 1; for ($q = 0; $q -lt $est; $q++) { if (-not $R.coros.Contains($q)) { $nEst++ } }
        if ($e -ne "$nEst") { $cambiosH.Add(("d{0}: etiqueta «{1}» -> «{2}»" -f $s, $e, $nEst)); $h.d[$s].e = "$nEst"; $tot.etiquetas++ }
      }
    }
  }
  # 4) Diapositivas transcritas a mano mirando las imágenes (correcciones-manuales.json).
  if ($man) {
    # «total»: número de diapositivas que debe quedar (p. ej. 614: portada + toda la letra).
    $total = $man.Value.PSObject.Properties['total']
    if ($total -and [int]$total.Value -lt $h.d.Count) {
      $h.d = @($h.d[0..([int]$total.Value - 1)])
      $cambiosH.Add(("quedan {0} diapositivas (correcciones-manuales.json)" -f $total.Value))
    }
    foreach ($ds in $man.Value.PSObject.Properties) {
      if ($ds.Name -eq 'total') { continue }
      $i = [int]$ds.Name
      if ($i -lt 1 -or $i -ge $h.d.Count) { $avisos.Add("AVISO: correcciones-manuales.json nombra la diapositiva $i, que no existe"); continue }
      $antes = ($h.d[$i].l -join ' / ')
      $h.d[$i].l = [string[]]@($ds.Value.l); $h.d[$i].e = "$($ds.Value.e)"
      $despues = ($h.d[$i].l -join ' / ')
      if ($antes -ne $despues) { $cambiosH.Add(("d{0}: a mano, según la imagen: «{1}» -> «{2}»" -f $i, (Corto $antes), (Corto $despues))) }
      else { $cambiosH.Add(("d{0}: revisada con la imagen, está bien" -f $i)) }
    }
    $tot.manuales++
  }
  if ($cambiosH.Count -or $avisos.Count) {
    $inf.Add(""); $inf.Add(("Himno {0} · {1}" -f $num, $R.titulo))
    foreach ($c in $avisos) { $inf.Add("   $c") }
    foreach ($c in $cambiosH) { $inf.Add("   $c") }
  }
  if ($cambiosH.Count) { $tot.corregidos++; $tot.cambios += $cambiosH.Count }
}

$cab = @(
  "Revisión de letras.json: el texto de la app manda",
  ("Himnos: {0} · corregidos: {1} · cambios: {2} · etiquetas de estrofa arregladas: {3}" -f $tot.himnos, $tot.corregidos, $tot.cambios, $tot.etiquetas),
  ("Diapositivas con letra: {0} · ilegibles rellenadas con la app: {1} · sin poder arreglar (REVISAR): {2}" -f $tot.diapos, $tot.diaposRellenas, $tot.diaposSinArreglo),
  ("Palabras de la app que el OCR no vio y se añadieron (huecos): {0}" -f $tot.huecos),
  ("Himnos sin texto en la app (no se tocaron): {0}" -f ($tot.sinRef -join ', ')),
  ("Himnos con corrección manual (correcciones-manuales.json): {0}" -f $tot.manuales),
  "Formato: d<diapositiva>: «texto OCR» -> «texto corregido»"
)
[IO.File]::WriteAllLines($Informe, [string[]]($cab + $inf), $utf8)
$cab | ForEach-Object { Write-Host $_ }

if (-not $SoloInforme) {
  if (-not $Salida) { throw 'Falta -Salida' }
  $full = [IO.Path]::GetFullPath($Salida)
  if ($full -eq [IO.Path]::GetFullPath($Letras)) {
    $copia = Join-Path (Split-Path $full) 'letras.ocr.json'
    if (-not (Test-Path $copia)) { Copy-Item $full $copia; Write-Host "Copia del original: $copia" }
  }
  $json.origen = 'OCR de las diapositivas originales, corregido con texto de referencia'
  [IO.File]::WriteAllText($full, ($json | ConvertTo-Json -Depth 10 -Compress), $utf8)
  Write-Host "Guardado: $full"
}