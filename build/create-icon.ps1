Add-Type -AssemblyName System.Drawing

function New-RoundedRectPath {
    param([float]$x, [float]$y, [float]$w, [float]$h, [float]$r)
    $d = $r * 2.0
    $p = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $p.AddArc($x, $y, $d, $d, 180, 90)
    $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
    $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $p.CloseFigure()
    return $p
}

function New-PillPath {
    param([float]$x, [float]$y, [float]$w, [float]$h)
    $p = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $p.AddArc($x, $y, $h, $h, 90, 180)
    $p.AddArc($x + $w - $h, $y, $h, $h, 270, 180)
    $p.CloseFigure()
    return $p
}

function Draw-DoubleNote {
    param($g, [float]$scale, $brush, [float]$offsetX = 0.0, [float]$offsetY = 0.0, $rimPen = $null)

    # Apple Music-inspired smooth beamed double eighth note
    $leftX    = (80.0 + $offsetX) * $scale
    $rightX   = (132.0 + $offsetX) * $scale
    $beamTopL = (78.0 + $offsetY) * $scale
    $beamTopR = (63.0 + $offsetY) * $scale
    $beamH    = 24.0 * $scale
    $stemW    = 12.5 * $scale
    $bL       = $leftX - ($stemW / 2.0)
    $bR       = $rightX + ($stemW / 2.0)

    # Softly rounded beam using thick rounded stroke + polygon fill (no protruding corners)
    $beamPts = [System.Drawing.PointF[]]@(
        [System.Drawing.PointF]::new($bL + 4.0 * $scale, $beamTopL + 4.0 * $scale),
        [System.Drawing.PointF]::new($bR - 4.0 * $scale, $beamTopR + 4.0 * $scale),
        [System.Drawing.PointF]::new($bR - 4.0 * $scale, $beamTopR + $beamH - 4.0 * $scale),
        [System.Drawing.PointF]::new($bL + 4.0 * $scale, $beamTopL + $beamH - 4.0 * $scale)
    )
    $beamPath = [System.Drawing.Drawing2D.GraphicsPath]::new()
    $beamPath.AddPolygon($beamPts)
    $g.FillPath($brush, $beamPath)

    $roundPen = [System.Drawing.Pen]::new($brush, [float](8.0 * $scale))
    $roundPen.LineJoin = [System.Drawing.Drawing2D.LineJoin]::Round
    $g.DrawPath($roundPen, $beamPath)
    $roundPen.Dispose()
    $beamPath.Dispose()

    # Left stem
    $leftStem = New-RoundedRectPath $bL ($beamTopL + 6.0 * $scale) $stemW (92.0 * $scale) (3.5 * $scale)
    $g.FillPath($brush, $leftStem)
    $leftStem.Dispose()

    # Right stem
    $rightStem = New-RoundedRectPath ($bR - $stemW) ($beamTopR + 6.0 * $scale) $stemW (92.0 * $scale) (3.5 * $scale)
    $g.FillPath($brush, $rightStem)
    $rightStem.Dispose()

    # Left notehead (tilted teardrop oval)
    $s1 = $g.Save()
    $g.TranslateTransform((66.0 + $offsetX) * $scale, (171.0 + $offsetY) * $scale)
    $g.RotateTransform(-22)
    $g.FillEllipse($brush, [float](-22.5 * $scale), [float](-16.5 * $scale), [float](45.0 * $scale), [float](33.0 * $scale))
    $g.Restore($s1)

    # Right notehead (tilted teardrop oval)
    $s2 = $g.Save()
    $g.TranslateTransform((118.0 + $offsetX) * $scale, (156.0 + $offsetY) * $scale)
    $g.RotateTransform(-22)
    $g.FillEllipse($brush, [float](-22.5 * $scale), [float](-16.5 * $scale), [float](45.0 * $scale), [float](33.0 * $scale))
    $g.Restore($s2)

    if ($rimPen -ne $null) {
        $g.DrawLine($rimPen, $bL + 4.5 * $scale, $beamTopL + 1.5 * $scale, $bR - 4.5 * $scale, $beamTopR + 1.5 * $scale)
    }
}

function New-AppIcon {
    param(
        [string]$PngPath = "build/icon.png",
        [string]$IcoPath = "build/icon.ico"
    )

    $sizes = @(512, 256, 128, 64, 48, 32, 16)
    $bitmaps = @()

    foreach ($size in $sizes) {
        $bmp = [System.Drawing.Bitmap]::new($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
        $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
        $g.Clear([System.Drawing.Color]::Transparent)

        [float]$scale = [float]$size / 256.0

        # 1. Clean Apple Music-style White/Pearl Rounded Squircle
        [float]$pad = 8.0 * $scale
        [float]$w = 240.0 * $scale
        [float]$h = 240.0 * $scale
        [float]$radius = 56.0 * $scale
        $bgPath = New-RoundedRectPath $pad $pad $w $h $radius

        $bgBrush = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
            [System.Drawing.PointF]::new(0, 0),
            [System.Drawing.PointF]::new($size, $size),
            [System.Drawing.Color]::FromArgb(255, 255, 255, 255),
            [System.Drawing.Color]::FromArgb(255, 236, 240, 246)
        )
        $g.FillPath($bgBrush, $bgPath)

        # Clip subtle color ambient splash strictly inside the squircle
        $g.SetClip($bgPath)
        $splashPath = [System.Drawing.Drawing2D.GraphicsPath]::new()
        $splashPath.AddEllipse([float](120.0 * $scale), [float](68.0 * $scale), [float](148.0 * $scale), [float](124.0 * $scale))
        $splashBrush = [System.Drawing.Drawing2D.PathGradientBrush]::new($splashPath)
        $splashBrush.CenterColor = [System.Drawing.Color]::FromArgb(52, 56, 189, 248)
        $splashBrush.SurroundColors = @([System.Drawing.Color]::FromArgb(0, 168, 85, 247))
        $g.FillPath($splashBrush, $splashPath)
        $splashBrush.Dispose()
        $splashPath.Dispose()
        $g.ResetClip()

        # Subtle crisp outer hairline so icon works on both light and dark taskbars
        $borderPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(95, 148, 163, 184), [Math]::Max(1.0, 2.2 * $scale))
        $g.DrawPath($borderPen, $bgPath)
        $borderPen.Dispose()
        $bgBrush.Dispose()

        # 2. Soft Layered Shadow under Double Eighth Note
        foreach ($layer in @(
            @{ oy = 3.0; a = 14 },
            @{ oy = 5.5; a = 11 },
            @{ oy = 8.0; a = 8 }
        )) {
            $shadowBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb($layer.a, 15, 23, 42))
            Draw-DoubleNote -g $g -scale $scale -brush $shadowBrush -offsetX 0.0 -offsetY $layer.oy
            $shadowBrush.Dispose()
        }

        # 3. Bold Obsidian Beamed Double Eighth Note (Left-of-center)
        $noteBrush = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
            [System.Drawing.PointF]::new(40 * $scale, 64 * $scale),
            [System.Drawing.PointF]::new(140 * $scale, 192 * $scale),
            [System.Drawing.Color]::FromArgb(255, 12, 16, 23),
            [System.Drawing.Color]::FromArgb(255, 36, 42, 54)
        )
        $rimPen = [System.Drawing.Pen]::new([System.Drawing.Color]::FromArgb(90, 255, 255, 255), [Math]::Max(0.8, 1.8 * $scale))
        $rimPen.StartCap = [System.Drawing.Drawing2D.LineCap]::Round
        $rimPen.EndCap = [System.Drawing.Drawing2D.LineCap]::Round
        Draw-DoubleNote -g $g -scale $scale -brush $noteBrush -offsetX 0.0 -offsetY 0.0 -rimPen $rimPen
        $rimPen.Dispose()
        $noteBrush.Dispose()

        # 4. Minimalist Lyric Lines (Right side) with small Cyan -> Violet color splash on active line
        [float]$lx = 158.0 * $scale

        # Top lyric line (muted slate)
        $lineTop = New-PillPath $lx (102.0 * $scale) (46.0 * $scale) ([Math]::Max(2.0, 11.5 * $scale))
        $lineTopBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(145, 100, 116, 139))
        $g.FillPath($lineTopBrush, $lineTop)
        $lineTopBrush.Dispose()
        $lineTop.Dispose()

        # Active middle lyric line (subtle vibrant splash of cyan -> violet)
        $lineMid = New-PillPath $lx (125.0 * $scale) (60.0 * $scale) ([Math]::Max(2.5, 14.0 * $scale))
        $lineMidBrush = [System.Drawing.Drawing2D.LinearGradientBrush]::new(
            [System.Drawing.PointF]::new($lx, 125.0 * $scale),
            [System.Drawing.PointF]::new($lx + 60.0 * $scale, 139.0 * $scale),
            [System.Drawing.Color]::FromArgb(255, 14, 165, 233),  # #0ea5e9
            [System.Drawing.Color]::FromArgb(255, 139, 92, 246)   # #8b5cf6
        )
        $g.FillPath($lineMidBrush, $lineMid)
        $lineMidBrush.Dispose()
        $lineMid.Dispose()

        # Bottom lyric line (muted slate)
        $lineBot = New-PillPath $lx (151.0 * $scale) (40.0 * $scale) ([Math]::Max(2.0, 11.5 * $scale))
        $lineBotBrush = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::FromArgb(110, 100, 116, 139))
        $g.FillPath($lineBotBrush, $lineBot)
        $lineBotBrush.Dispose()
        $lineBot.Dispose()

        $bgPath.Dispose()
        $g.Dispose()
        $bitmaps += $bmp
    }

    # Save 512x512 PNG
    $bitmaps[0].Save($PngPath, [System.Drawing.Imaging.ImageFormat]::Png)
    Write-Output "Successfully saved PNG to $PngPath"

    # Save multi-res Windows .ico file (ICO entries max out at 256x256)
    $icoBitmaps = $bitmaps | Where-Object { $_.Width -le 256 }
    $fs = [System.IO.File]::Create($IcoPath)
    $bw = [System.IO.BinaryWriter]::new($fs)

    # ICONDIR header (6 bytes)
    $bw.Write([UInt16]0) # Reserved
    $bw.Write([UInt16]1) # Type 1 = ICO
    $bw.Write([UInt16]$icoBitmaps.Count) # Count of images

    $offset = 6 + (16 * $icoBitmaps.Count)
    $pngStreams = @()

    foreach ($bmp in $icoBitmaps) {
        $ms = [System.IO.MemoryStream]::new()
        $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
        $bytes = $ms.ToArray()
        $pngStreams += ,$bytes

        $w = if ($bmp.Width -ge 256) { 0 } else { [byte]$bmp.Width }
        $h = if ($bmp.Height -ge 256) { 0 } else { [byte]$bmp.Height }

        $bw.Write([byte]$w)
        $bw.Write([byte]$h)
        $bw.Write([byte]0)   # Color count
        $bw.Write([byte]0)   # Reserved
        $bw.Write([UInt16]1) # Color planes
        $bw.Write([UInt16]32) # Bits per pixel
        $bw.Write([UInt32]$bytes.Length) # Image size in bytes
        $bw.Write([UInt32]$offset)       # Image offset

        $offset += $bytes.Length
    }

    foreach ($bytes in $pngStreams) {
        $bw.Write($bytes)
    }

    $bw.Flush()
    $fs.Close()
    Write-Output "Successfully saved multi-resolution ICO to $IcoPath"

    foreach ($bmp in $bitmaps) {
        $bmp.Dispose()
    }
}

New-AppIcon
