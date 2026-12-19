# Windows PowerShell 5.1 / GDI+.  Binary input and output only. No temp files.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$inputBytes = New-Object IO.MemoryStream
[Console]::OpenStandardInput().CopyTo($inputBytes)
$inputBytes.Position = 0
$source = [Drawing.Image]::FromStream($inputBytes,$false,$true)
if ($source.Width * [long]$source.Height -gt 25000000) { throw 'Too large' }
$ratio = [Math]::Min(1.0,2048.0/[Math]::Max($source.Width,$source.Height))
$w = [int][Math]::Round($source.Width*$ratio)
$h = [int][Math]::Round($source.Height*$ratio)
$canvas = [Drawing.Bitmap]::new($w,$h,[Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g = [Drawing.Graphics]::FromImage($canvas)
$g.Clear([Drawing.Color]::White)
$g.InterpolationMode = [Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.DrawImage($source,0,0,$w,$h)
$source.Dispose()
$inputBytes.Dispose()
# The two ideographs are kept as code points for non-UTF8 Windows shells.
$label = 'AI ' + [char]0x751F + [char]0x6210
$unit = [Math]::Max(12,[Math]::Round([Math]::Min($w,$h)*0.032))
$family = $null
foreach ($name in @('Microsoft YaHei UI','Microsoft YaHei','SimHei','SimSun','Noto Sans CJK SC')) {
    try { $family = [Drawing.FontFamily]::new($name); break } catch {}
}
if (!$family) { throw 'Chinese font required' }
$font = [Drawing.Font]::new($family,[single]$unit,[Drawing.FontStyle]::Bold,[Drawing.GraphicsUnit]::Pixel)
$size = $g.MeasureString($label,$font)
$padding = [int][Math]::Ceiling($unit*0.56)
$boxW = [int][Math]::Ceiling($size.Width + 0.8*$unit)
$boxH = [int][Math]::Ceiling($unit*1.62)
$x = $w - $boxW - $padding
$y = $h - $boxH - $padding
if ($x -lt 0 -or $y -lt 0) { throw 'Too small' }
$d = [int][Math]::Round($unit*0.64)
$path = [Drawing.Drawing2D.GraphicsPath]::new()
$path.AddArc($x,$y,$d,$d,180,90)
$path.AddArc(($x+$boxW-$d),$y,$d,$d,270,90)
$path.AddArc(($x+$boxW-$d),($y+$boxH-$d),$d,$d,0,90)
$path.AddArc($x,($y+$boxH-$d),$d,$d,90,90)
$path.CloseFigure()
$back = [Drawing.SolidBrush]::new([Drawing.Color]::FromArgb(199,17,26,23))
$g.FillPath($back,$path)
$fmt = [Drawing.StringFormat]::new()
$fmt.Alignment = $fmt.LineAlignment = [Drawing.StringAlignment]::Center
$rect = [Drawing.RectangleF]::new($x,$y,$boxW,$boxH)
$g.DrawString($label,$font,[Drawing.Brushes]::White,$rect,$fmt)
$fmt.Dispose();$back.Dispose();$path.Dispose();$font.Dispose();$family.Dispose();$g.Dispose()
$codec = [Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object MimeType -eq 'image/jpeg'
$params = [Drawing.Imaging.EncoderParameters]::new(1)
$params.Param[0] = [Drawing.Imaging.EncoderParameter]::new([Drawing.Imaging.Encoder]::Quality,[long]93)
$out = [IO.MemoryStream]::new()
$canvas.Save($out,$codec,$params)
$out.WriteTo([Console]::OpenStandardOutput())
$out.Dispose();$params.Dispose();$canvas.Dispose()
