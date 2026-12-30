# Musique pour le compagnon : cherche dans Amazon Music, et commande la lecture par Windows. La demande arrive en JSON (base64).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$ask = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())) | ConvertFrom-Json

function Answer($value) {
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $value -Compress -Depth 4))
  exit 0
}
function Refuse($why) { Answer @{ refused = $why } }

# --- Lecture en cours, telle que Windows la connaît ---------------------------

Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties, Windows.Media.Control, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]
function Await($operation, $type) {
  $task = $asTask.MakeGenericMethod($type).Invoke($null, @($operation))
  if (-not $task.Wait(5000)) { return $null }
  $task.Result
}
$manager = Await ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])
function Session($only) {
  if (-not $manager) { return $null }
  if ($only) { return $manager.GetSessions() | Where-Object { $_.SourceAppUserModelId -like $only } | Select-Object -First 1 }
  $manager.GetCurrentSession()
}
function Playing($session) {
  if (-not $session) { return @{ status = 'none'; title = ''; artist = '' } }
  $media = $null
  try { $media = Await ($session.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]) } catch {}
  @{ status = [string]$session.GetPlaybackInfo().PlaybackStatus; title = [string]$media.Title; artist = [string]$media.Artist }
}

if ($ask.do -eq 'media') {
  $session = Session $null
  if (-not $session) { Refuse 'Aucune musique n''est en cours sur le PC.' }
  if ($ask.action -ne 'now') {
    $before = Playing $session
    $done = switch ($ask.action) {
      'play' { Await ($session.TryPlayAsync()) ([bool]) }
      'pause' { Await ($session.TryPauseAsync()) ([bool]) }
      'next' { Await ($session.TrySkipNextAsync()) ([bool]) }
      'previous' { Await ($session.TrySkipPreviousAsync()) ([bool]) }
    }
    if (-not $done) { Refuse 'Le lecteur a refusé cette commande.' }
    for ($i = 0; $i -lt 10; $i++) {
      Start-Sleep -Milliseconds 300
      $now = Playing $session
      if ($now.status -ne $before.status -or $now.title -ne $before.title) { break }
    }
  }
  Answer (Playing $session)
}

# --- Amazon Music -------------------------------------------------------------

Add-Type -ReferencedAssemblies Accessibility -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;
using Accessibility;

public class Node {
  public int role, state, x, y, w, h, depth; public string name, value;
  internal IAccessible acc; internal object id;
  public bool Shown { get { return (state & 0x18000) == 0 && w > 1 && h > 1; } }
  /// Action par défaut de l'élément, comme un clic mais sans déplacer la souris.
  public bool Press() { try { acc.accDoDefaultAction(id); return true; } catch { return false; } }
  public string Action { get { try { return acc.get_accDefaultAction(id) ?? ""; } catch { return ""; } } }
  public bool Focus() { try { acc.accSelect(1, id); return true; } catch { return false; } }
  public bool Focused { get { try { return (Convert.ToInt32(acc.get_accState(id)) & 4) != 0; } catch { return false; } } }
}

/// Fenêtre d'Amazon Music, lue par l'ancienne accessibilité de Windows : la nouvelle n'y voit qu'un cadre vide.
public static class Music {
  delegate bool Each(IntPtr w, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr w, Each e, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr w);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr w, int how);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, Input[] i, int size);
  [DllImport("oleacc.dll")] static extern int AccessibleObjectFromWindow(IntPtr w, uint id, ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object acc);
  [DllImport("oleacc.dll")] static extern int AccessibleChildren(IAccessible a, int start, int count, [Out, MarshalAs(UnmanagedType.LPArray, SizeParamIndex = 2)] object[] all, out int got);

  [StructLayout(LayoutKind.Sequential)] struct Key { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct Mouse { public int x, y; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct Either { [FieldOffset(0)] public Key key; [FieldOffset(0)] public Mouse mouse; }
  [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public Either u; }

  static string Class(IntPtr w) { var s = new StringBuilder(256); GetClassName(w, s, 256); return s.ToString(); }
  /// La fenêtre doit porter cette classe et appartenir à ce programme : une autre ne peut pas se faire passer pour elle.
  public static IntPtr Window() {
    IntPtr found = IntPtr.Zero;
    EnumWindows((w, p) => {
      if (!IsWindowVisible(w) || Class(w) != "Amazon Music") return true;
      uint pid; GetWindowThreadProcessId(w, out pid);
      try { if (!System.Diagnostics.Process.GetProcessById((int)pid).ProcessName.Equals("Amazon Music", StringComparison.OrdinalIgnoreCase)) return true; } catch { return true; }
      found = w;
      return false;
    }, IntPtr.Zero);
    return found;
  }
  public static bool Front(IntPtr w) {
    if (IsIconic(w)) ShowWindow(w, 9);
    for (int i = 0; i < 20 && GetForegroundWindow() != w; i++) { SetForegroundWindow(w); System.Threading.Thread.Sleep(50); }
    return GetForegroundWindow() == w;
  }
  public static List<Node> Read(IntPtr main) {
    var all = new List<Node>();
    IntPtr page = IntPtr.Zero;
    EnumChildWindows(main, (w, p) => { if (Class(w) == "Chrome_RenderWidgetHostHWND") { page = w; return false; } return true; }, IntPtr.Zero);
    if (page == IntPtr.Zero) return all;
    var iid = new Guid("618736e0-3c3d-11cf-810c-00aa00389b71");
    object root;
    if (AccessibleObjectFromWindow(page, 0xFFFFFFFC, ref iid, out root) != 0) return all;
    Walk(root as IAccessible, 0, all);
    return all;
  }
  static void Walk(IAccessible a, int depth, List<Node> all) {
    if (a == null || depth > 60 || all.Count > 4000) return;
    Add(a, 0, depth, all);
    int count = 0, got = 0;
    try { count = a.accChildCount; } catch {}
    if (count <= 0 || count > 2000) return;
    var kids = new object[count];
    if (AccessibleChildren(a, 0, count, kids, out got) < 0) return;
    for (int i = 0; i < got; i++) {
      var kid = kids[i] as IAccessible;
      if (kid != null) Walk(kid, depth + 1, all); else if (kids[i] is int) Add(a, kids[i], depth + 1, all);
    }
  }
  static void Add(IAccessible a, object id, int depth, List<Node> all) {
    var n = new Node { acc = a, id = id, depth = depth, name = "", value = "" };
    try { n.role = Convert.ToInt32(a.get_accRole(id)); } catch { return; }
    try { n.name = (a.get_accName(id) ?? "").Trim(); } catch {}
    try { n.state = Convert.ToInt32(a.get_accState(id)); } catch {}
    try { a.accLocation(out n.x, out n.y, out n.w, out n.h, id); } catch {}
    if (n.role == 42) try { n.value = a.get_accValue(id) ?? ""; } catch {}
    all.Add(n);
  }
  static Input Press(ushort vk, ushort scan, uint flags) { var i = new Input { type = 1 }; i.u.key = new Key { vk = vk, scan = scan, flags = flags }; return i; }
  static bool Send(IntPtr w, params Input[] all) { return GetForegroundWindow() == w && SendInput((uint)all.Length, all, Marshal.SizeOf(typeof(Input))) == all.Length; }
  /// Remplace le champ par ce texte, caractère par caractère, tant que la même fenêtre reste devant.
  public static bool Type(IntPtr w, string text) {
    if (!Send(w, Press(0x11, 0, 0), Press(0x41, 0, 0), Press(0x41, 0, 2), Press(0x11, 0, 2))) return false;
    foreach (char c in text) {
      if (!Send(w, Press(0, c, 4), Press(0, c, 6))) return false;
      System.Threading.Thread.Sleep(8);
    }
    return true;
  }
  public static bool Enter(IntPtr w) { return Send(w, Press(0x0D, 0, 0), Press(0x0D, 0, 2)); }
}
'@

$APP = 'AmazonMobileLLC.AmazonMusic_*'
# PowerShell ne distingue pas les majuscules : aucune variable ne doit reprendre ces noms.
$EDIT = 42; $BUTTON = 43; $LINK = 30
$PLAY = '^(lire|lecture|play|tout lire|play all)\b'

function Plain([string]$text) {
  $flat = -join ($text.Normalize('FormD').ToCharArray() | Where-Object { [Globalization.CharUnicodeInfo]::GetUnicodeCategory($_) -ne 'NonSpacingMark' })
  ($flat.ToLowerInvariant() -replace '[^\p{L}\p{N}]+', ' ').Trim()
}
function Until($seconds, [scriptblock]$look) {
  $end = (Get-Date).AddSeconds($seconds)
  do {
    $found = & $look
    if ($found) { return $found }
    Start-Sleep -Milliseconds 400
  } while ((Get-Date) -lt $end)
}
function Field { [Music]::Read($w) | Where-Object { $_.role -eq $EDIT -and $_.Shown -and $_.name -match 'recherch|search' } | Select-Object -First 1 }

function Dump {
  , @([Music]::Read($w) | Where-Object { $_.Shown -and ($_.name -or $_.Action) -and $_.role -ne 15 } | Select-Object -First 400 role, name, value, Action, x, y, w, h, depth)
}
# Éléments entre le titre « Résultats de recherche pour … » et la barre du bas, qui affiche aussi l'artiste en cours.
function Results($words) {
  $all = @([Music]::Read($w)); $from = -1; $to = $all.Count
  for ($i = 0; $i -lt $all.Count; $i++) {
    $n = $all[$i]
    if ($n.role -ne 41) { continue }
    if ($from -lt 0) {
      if ($n.Shown -and (Plain $n.name) -match ('^(resultats|search results|results) .*' + [regex]::Escape($words) + '$')) { $from = $i }
    } elseif ($n.name -match '^\d{1,2}(:\d{2}){1,2}$') { $to = $i; break }
  }
  if ($from -ge 0 -and $to -gt $from + 1) { $all[($from + 1)..($to - 1)] }
}

$w = [Music]::Window()
if ($w -eq [IntPtr]::Zero) {
  if ($ask.id -notlike $APP) { Refuse 'Amazon Music n''est pas ouvert.' }
  Start-Process -FilePath "shell:AppsFolder\$($ask.id)"
  $null = Until 25 { $script:w = [Music]::Window(); $script:w -ne [IntPtr]::Zero }
  if ($w -eq [IntPtr]::Zero) { Refuse 'Amazon Music ne s''est pas ouvert.' }
}

# Relevé pour mettre au point : ce que montre la fenêtre, sans rien toucher.
if ($ask.do -eq 'dump') {
  Answer @{ nodes = (Dump) }
}

if ($ask.do -eq 'search') {
  $query = [string]$ask.query
  $title = [string]$ask.title
  $album = [string]$ask.album
  $singer = Plain ([string]$ask.artist)
  $before = Playing (Session $APP)
  # Ce morceau joue déjà : relancer sa ligne le mettrait en pause.
  if ($title -and -not $ask.dry -and -not $ask.page -and $before.status -eq 'Playing' -and (Plain $before.title) -eq (Plain $title) -and
    (-not $singer -or " $(Plain $before.artist) ".Contains(" $singer "))) { Answer $before }
  $field = Until 20 { Field }
  if (-not $field) { Refuse 'Le champ de recherche d''Amazon Music n''a pas été trouvé.' }
  if (-not [Music]::Front($w)) { Refuse 'Amazon Music n''est pas passé devant : rien n''a été cherché.' }
  $null = $field.Focus()
  if (-not (Until 1 { $field.Focused })) { $null = $field.Press() }
  # Rien n'est tapé tant que le clavier n'est pas dans ce champ-là.
  if (-not (Until 2 { $f = Field; $f -and $f.Focused })) { Refuse 'Le champ de recherche n''a pas pris le clavier : rien n''a été cherché.' }
  if (-not [Music]::Type($w, $query)) { Refuse 'La recherche s''est arrêtée en route : la fenêtre n''était plus devant.' }
  if (-not [Music]::Enter($w)) { Refuse 'La recherche s''est arrêtée en route : la fenêtre n''était plus devant.' }
  # Lien du titre ou de l'album s'il est demandé, sinon de l'artiste : d'abord le nom exact, puis celui qui le contient.
  $words = Plain $query
  $aim = Plain $(if ($title) { $title } elseif ($album) { $album } else { $query })
  # La page se remplit peu à peu : un résultat moins bon n'est retenu qu'après quelques secondes.
  $patience = (Get-Date).AddSeconds(5)
  $best = Until 12 {
    $list = @(Results $words | Where-Object { $_.Shown })
    $near = @(for ($i = 0; $i -lt $list.Count; $i++) {
      if ($list[$i].role -ne $LINK -or -not " $(Plain $list[$i].name) ".Contains(" $aim ")) { continue }
      # Une ligne donne la pochette, son bouton de lecture sans nom, parfois le genre (TITRE, ALBUM…), le titre, puis l'artiste.
      $by = ''
      for ($j = $i + 1; $j -lt $list.Count; $j++) { if ($list[$j].role -eq $LINK) { $by = " $(Plain $list[$j].name) "; break } }
      $k = $i - 1; $kind = ''
      if ($k -ge 1 -and $list[$k].role -eq 41) { $kind = Plain $list[$k].name; $k-- }
      $cover = if ($k -ge 1 -and $list[$k].role -eq $BUTTON -and -not $list[$k].name -and $list[$k - 1].role -eq 40) { $list[$k] }
      $exact = (Plain $list[$i].name) -eq $aim
      $match = -not ($title -or $album) -or -not $singer -or $by.Contains(" $singer ")
      $score = 4 * [int]$match + 2 * [int]$exact + [int](($kind -eq 'album') -eq [bool]$album)
      [pscustomobject]@{ node = $list[$i]; cover = $cover; score = $score; rank = $i; sure = ($exact -and $match) }
    })
    $first = $near | Sort-Object @{ Expression = 'score'; Descending = $true }, rank | Select-Object -First 1
    if ($first -and ($first.sure -or (Get-Date) -gt $patience)) { $first }
  }
  $target = $best.node
  if ($ask.dry) { Answer @{ target = [string]$target.name; nodes = (Dump) } }
  if (-not $target) { Refuse "Amazon Music n'a rien trouvé pour « $query »." }
  # Le bouton posé sur la pochette lance ce résultat-là, mais met en pause un artiste déjà en cours : il ne sert qu'aux titres.
  # Sinon, la page de l'artiste ou de l'album en a un autre.
  $start = if ($title -and -not $ask.page) { $best.cover }
  if (-not $start) {
    if (-not $target.Press()) { Refuse 'Les résultats sont affichés, mais Aira n''a pas pu ouvrir celui-ci.' }
    $start = Until 15 { [Music]::Read($w) | Where-Object { $_.role -eq $BUTTON -and $_.Shown -and $_.name -match $PLAY } | Select-Object -First 1 }
  }
  if ($ask.page) { Answer @{ target = [string]$target.name; nodes = (Dump) } }
  if (-not $start -or -not $start.Press()) { Refuse 'La page est ouverte, mais Aira n''y a pas trouvé de bouton de lecture.' }
  # Seul Windows dit ce qui joue vraiment.
  $wanted = if ($title) { " $aim " }
  $now = Until 12 {
    $p = Playing (Session $APP)
    $moved = $p.title -ne $before.title -or $p.artist -ne $before.artist
    if ($p.status -eq 'Playing' -and $p.title -and $(if ($wanted) { " $(Plain $p.title) ".Contains($wanted) } else { $moved })) { $p }
  }
  if (-not $now) {
    $now = Playing (Session $APP)
    # Le bouton a servi de pause : la musique d'avant reprend.
    if ($before.status -eq 'Playing' -and $now.status -eq 'Paused') {
      $null = Await ((Session $APP).TryPlayAsync()) ([bool])
      Start-Sleep -Milliseconds 600
      $now = Playing (Session $APP)
    }
    if ($now.title -eq $before.title -and $now.artist -eq $before.artist) { $now.unchanged = $true }
    if ($wanted) { $now.other = $true }
  }
  Answer $now
}
Refuse 'Demande inconnue.'
