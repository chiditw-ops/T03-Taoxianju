# Windows offline Mandarin speech. Receives only base64 UTF-8 text on standard input.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
$null = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
$speaker = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::new()
$voices = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.Language -eq 'zh-CN' }
$voice = $voices | Where-Object { $_.DisplayName -match "Huihui" } | Select-Object -First 1
if (!$voice) { $voice = $voices | Select-Object -First 1 }
if (!$voice) { throw "Chinese voice unavailable" }
$speaker.Voice = $voice
$task = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq "AsTask" -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1
$awaitTask = $task.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
try {
 while ($null -ne ($inputLine = [Console]::ReadLine())) {
  $message = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($inputLine))
  $op = $speaker.SynthesizeTextToStreamAsync($message)
  $stream = $awaitTask.Invoke($null,@($op)).GetAwaiter().GetResult()
  $source = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
  $memory = [IO.MemoryStream]::new()
  try {
    $source.CopyTo($memory)
    [Console]::WriteLine([Convert]::ToBase64String($memory.ToArray()))
  } finally { $source.Dispose();$stream.Dispose();$memory.Dispose() }
 }
} finally { $speaker.Dispose() }
