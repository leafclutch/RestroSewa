# Draws a ticket layout (JSON from ../ticket-image.mjs) as a 1-bit bitmap for a thermal head.
# Sizes in the layout are CSS px, matching the browser-printed ticket; output is raw rows of
# packed pixels (1 = white, as GDI+ stores them), layout.widthDots / 8 bytes per row.
# Keep this file ASCII: Windows PowerShell 5.1 misreads UTF-8 scripts without a BOM.
param(
  [Parameter(Mandatory = $true)][string]$LayoutFile,
  [Parameter(Mandatory = $true)][string]$OutFile
)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$layout = [IO.File]::ReadAllText($LayoutFile, [Text.Encoding]::UTF8) | ConvertFrom-Json
$scale = [double]$layout.scale
$pad = [double]$layout.padding
$width = [double]$layout.widthDots / $scale - 2 * $pad
$lineHeight = [double]$layout.lineHeight

$fmt = New-Object Drawing.StringFormat ([Drawing.StringFormat]::GenericTypographic)
$fmt.FormatFlags = $fmt.FormatFlags -bor [Drawing.StringFormatFlags]::MeasureTrailingSpaces -bor [Drawing.StringFormatFlags]::NoWrap
$hint = [Drawing.Text.TextRenderingHint]::SingleBitPerPixelGridFit
$probe = New-Object Drawing.Bitmap 1, 1
$pg = [Drawing.Graphics]::FromImage($probe)
$pg.TextRenderingHint = $hint

$fonts = @{}
function Get-TicketFont($run) {
  $key = "$($run.size)|$($run.bold)|$($run.italic)"
  if (-not $fonts.ContainsKey($key)) {
    $style = [Drawing.FontStyle]::Regular
    if ($run.bold) { $style = $style -bor [Drawing.FontStyle]::Bold }
    if ($run.italic) { $style = $style -bor [Drawing.FontStyle]::Italic }
    $f = New-Object Drawing.Font 'Consolas', ([single]($run.size * $scale)), $style, ([Drawing.GraphicsUnit]::Pixel)
    $em = $f.FontFamily.GetEmHeight($style)
    $fonts[$key] = @{
      font    = $f
      ascent  = $run.size * $f.FontFamily.GetCellAscent($style) / $em
      descent = $run.size * $f.FontFamily.GetCellDescent($style) / $em
    }
  }
  return $fonts[$key]
}

function Measure-Text([string]$text, $run) {
  if ($text.Length -eq 0) { return 0.0 }
  $w = $pg.MeasureString($text, (Get-TicketFont $run).font, [Drawing.PointF]::Empty, $fmt).Width / $scale
  return $w + [double]$run.spacing * $text.Length
}

# Wrap runs at spaces, breaking a word only when it cannot fit on a line of its own.
function Split-Lines($runs, [double]$maxWidth) {
  $lines = New-Object Collections.ArrayList
  $line = New-Object Collections.ArrayList
  $used = 0.0
  foreach ($run in $runs) {
    foreach ($m in [regex]::Matches([string]$run.text, '\s+|\S+')) {
      $word = $m.Value
      $w = Measure-Text $word $run
      if ($used + $w -gt $maxWidth + 0.01) {
        if ($word.Trim().Length -eq 0) { continue }
        if ($line.Count -gt 0) {
          [void]$lines.Add($line); $line = New-Object Collections.ArrayList; $used = 0.0
        }
        while ($w -gt $maxWidth + 0.01 -and $word.Length -gt 1) {
          $n = $word.Length - 1
          while ($n -gt 1 -and (Measure-Text $word.Substring(0, $n) $run) -gt $maxWidth) { $n-- }
          $head = New-Object Collections.ArrayList
          [void]$head.Add(@{ text = $word.Substring(0, $n); run = $run; width = $maxWidth })
          [void]$lines.Add($head)
          $word = $word.Substring($n)
          $w = Measure-Text $word $run
        }
      }
      if ($line.Count -eq 0 -and $word.Trim().Length -eq 0) { continue }
      [void]$line.Add(@{ text = $word; run = $run; width = $w })
      $used += $w
    }
  }
  if ($line.Count -gt 0) { [void]$lines.Add($line) }
  return , $lines
}

$draws = New-Object Collections.ArrayList
$rules = New-Object Collections.ArrayList

# Queue one block of text and return its height.
function Add-Cell($runs, [double]$x, [double]$w, [string]$align, [double]$top) {
  $y = $top
  foreach ($line in (Split-Lines $runs $w)) {
    $total = 0.0; $size = 0.0; $base = $null
    foreach ($t in $line) {
      $total += $t.width
      if ($t.run.size -gt $size) { $size = $t.run.size; $base = Get-TicketFont $t.run }
    }
    $h = $size * $lineHeight
    $baseline = $y + ($h - $base.ascent - $base.descent) / 2 + $base.ascent
    $cx = $x
    if ($align -eq 'center') { $cx = $x + ($w - $total) / 2 }
    if ($align -eq 'right') { $cx = $x + $w - $total }
    foreach ($t in $line) {
      $f = Get-TicketFont $t.run
      if ([double]$t.run.spacing -gt 0) {
        foreach ($ch in $t.text.ToCharArray()) {
          [void]$draws.Add(@{ text = [string]$ch; font = $f.font; x = $cx; y = $baseline - $f.ascent })
          $cx += Measure-Text ([string]$ch) $t.run
        }
      } else {
        [void]$draws.Add(@{ text = $t.text; font = $f.font; x = $cx; y = $baseline - $f.ascent })
        $cx += $t.width
      }
    }
    $y += $h
  }
  return $y - $top
}

$y = 0.0
$prevMargin = 0.0
foreach ($row in $layout.rows) {
  # Vertical margins collapse, as they do in the browser.
  $y += [Math]::Max($prevMargin, [double]$row.mt)
  $prevMargin = [double]$row.mb
  if ($row.type -eq 'divider') {
    [void]$rules.Add($y)
    $y += 1
    continue
  }
  $cells = @($row.cells)
  if ($row.type -eq 'line') {
    # Label left, value right; the value keeps its line and a long label wraps.
    $valueW = Measure-Text $cells[1].runs[0].text $cells[1].runs[0]
    $labelW = Measure-Text $cells[0].runs[0].text $cells[0].runs[0]
    $valueW = [Math]::Min($valueW, [Math]::Max($width - $labelW - 8, $width / 2)) + 0.5
    $a = Add-Cell $cells[0].runs 0 ($width - $valueW - 8) 'left' $y
    $b = Add-Cell $cells[1].runs ($width - $valueW) $valueW 'right' $y
    $y += [Math]::Max($a, $b)
    continue
  }
  $rowH = 0.0
  foreach ($c in $cells) {
    $h = Add-Cell $c.runs ([double]$c.x) ($width - [double]$c.x) $c.align $y
    if ($h -gt $rowH) { $rowH = $h }
  }
  $y += $rowH
}

$wDots = [int]$layout.widthDots
$hDots = [int][Math]::Ceiling($y * $scale) + 2
$bmp = New-Object Drawing.Bitmap $wDots, $hDots
$g = [Drawing.Graphics]::FromImage($bmp)
$g.Clear([Drawing.Color]::White)
$g.TextRenderingHint = $hint
foreach ($d in $draws) {
  $pt = New-Object Drawing.PointF ([single][Math]::Round(($d.x + $pad) * $scale)), ([single][Math]::Round($d.y * $scale))
  $g.DrawString($d.text, $d.font, [Drawing.Brushes]::Black, $pt, $fmt)
}
$dash = [int][Math]::Round(3 * $scale)
$thick = [int][Math]::Max(1, [Math]::Round($scale))
foreach ($r in $rules) {
  $right = ($width + $pad) * $scale
  for ($x = $pad * $scale; $x -lt $right; $x += 2 * $dash) {
    $g.FillRectangle([Drawing.Brushes]::Black, [int]$x, [int][Math]::Round($r * $scale), [int][Math]::Min($dash, $right - $x), $thick)
  }
}
$g.Dispose()

$rect = New-Object Drawing.Rectangle 0, 0, $wDots, $hDots
$mono = $bmp.Clone($rect, [Drawing.Imaging.PixelFormat]::Format1bppIndexed)
$data = $mono.LockBits($rect, [Drawing.Imaging.ImageLockMode]::ReadOnly, $mono.PixelFormat)
$bytes = New-Object byte[] ($data.Stride * $hDots)
[Runtime.InteropServices.Marshal]::Copy($data.Scan0, $bytes, 0, $bytes.Length)
$mono.UnlockBits($data)
[IO.File]::WriteAllBytes($OutFile, $bytes)
