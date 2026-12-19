# 위키문헌에서 저작권 만료 작품을 받아 data/works/*.txt 와 data/library.json 을 만든다.
# 사용법 (typing-site 폴더에서):  powershell -ExecutionPolicy Bypass -File tools/fetch-library.ps1
# 작품 추가: tools/works.json 에 한 줄 추가 후 다시 실행. 이미 받은 작품은 -Force 없이는 건너뜀.
param([switch]$Force)

$ErrorActionPreference = 'Stop'
$root  = Split-Path -Parent $PSScriptRoot
$utf8  = New-Object Text.UTF8Encoding($false)
$works = [IO.File]::ReadAllText("$PSScriptRoot\works.json", $utf8) | ConvertFrom-Json
$out   = Join-Path $root 'data\works'
New-Item -ItemType Directory -Force $out | Out-Null

# 위키문헌 문서 꾸밈 정리: 끝부분 라이선스·저작권·바깥 고리 절 잘라내기, 번호 제목 빼기, 이름 있는 장 제목은 글줄로
function Clean-Wiki([string]$text) {
  $text = $text -replace "`r", ''
  $m = [regex]::Match($text, "(?m)^=+\s*(라이선스|저작권|바깥 고리|각주|주석|같이 보기|참고 문헌)\s*=+\s*$")
  if ($m.Success) { $text = $text.Substring(0, $m.Index) }
  $lines = foreach ($ln in ($text -split "`n")) {
    $s = $ln.TrimEnd()
    if ($s -match '^=+\s*(.*?)\s*=+$') {
      $h = $Matches[1]
      if ($h -match '^([0-9]+|[IVXⅠ-Ⅻ]+|[가-하]|제\s*[0-9]+\s*[장회절])\.?$' -or $h -eq '') { continue }
      $h
    } elseif ($s -match '[가-힣A-Za-z0-9]' -or $s -eq '') { $s }
  }
  return (($lines -join "`n") -replace "`n{3,}", "`n`n").Trim()
}
$lib = @()
foreach ($w in $works) {
  $wiki = if ($w.wiki) { $w.wiki } else { $w.title }
  $file = Join-Path $out "$($w.id).txt"
  if ($Force -or -not (Test-Path $file)) {
    $u = 'https://ko.wikisource.org/w/api.php?action=query&prop=extracts&explaintext=1&redirects=1&format=json&titles=' + [uri]::EscapeDataString($wiki)
    $r = $null
    for ($try = 1; $try -le 4 -and -not $r; $try++) {
      try { $r = Invoke-WebRequest -Uri $u -UserAgent 'typing-practice-site/0.1 (public-domain library builder)' -UseBasicParsing }
      catch { $wait = 20 * $try; Write-Warning "요청 제한, $wait초 후 다시 시도 ($try/4)"; Start-Sleep -Seconds $wait }
    }
    if (-not $r) { throw "$($w.title): 받기 실패" }
    $j = [Text.Encoding]::UTF8.GetString($r.RawContentStream.ToArray()) | ConvertFrom-Json
    $p = $j.query.pages.PSObject.Properties.Value | Select-Object -First 1
    $text = [string]$p.extract
    # 장식 기호만 있는 줄 제거, 연속 빈 줄 정리
    $text = Clean-Wiki $text
    if ($text.Length -lt 1000) { Write-Warning "$($w.title): 본문이 너무 짧아 건너뜀 ($($text.Length)자)"; continue }
    [IO.File]::WriteAllText($file, $text, $utf8)
    Start-Sleep -Seconds 3   # 위키문헌 요청 제한 배려
    Write-Host ("받음  {0,-14} {1,8:N0}자" -f $w.title, $text.Length)
  }
  $text  = Clean-Wiki ([IO.File]::ReadAllText($file, $utf8))
  [IO.File]::WriteAllText($file, $text, $utf8)   # 이미 받은 파일도 정리 규칙을 다시 적용
  $chars = ($text -replace '\s', '').Length
  $lib += [ordered]@{
    id = $w.id; title = $w.title; author = $w.author; year = $w.year; genre = $w.genre
    chars = $chars
    source = 'https://ko.wikisource.org/wiki/' + [uri]::EscapeDataString($wiki).Replace('%20', '_')
  }
}
[IO.File]::WriteAllText((Join-Path $root 'data\library.json'), ($lib | ConvertTo-Json -Depth 3), $utf8)
Write-Host "data/library.json: $($lib.Count)편"
