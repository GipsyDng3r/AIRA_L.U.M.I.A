# Applications et fenêtres de Windows, pour le compagnon. La demande arrive en JSON (base64) sur l'entrée standard.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object Text.UTF8Encoding $false
$ask = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadLine())) | ConvertFrom-Json

function Answer($value) {
  [Console]::Out.WriteLine((ConvertTo-Json -InputObject $value -Compress -Depth 4))
  exit 0
}
function Refuse($why) { Answer @{ refused = $why } }

if ($ask.do -eq 'apps') {
  Answer @{ apps = @(Get-StartApps | ForEach-Object { @{ name = [string]$_.Name; id = [string]$_.AppID } }) }
}

if ($ask.do -eq 'launch') {
  # Par Windows, et non comme programme enfant : l'application ne dépend pas du compagnon.
  Start-Process -FilePath "shell:AppsFolder\$($ask.id)"
  Answer @{ done = $true }
}

Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class Pc {
  delegate bool Each(IntPtr w, IntPtr p);
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr w);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr w, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr w, out uint pid);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr w);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr w, int how);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, int a, out int v, int size);
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, Input[] i, int size);

  [StructLayout(LayoutKind.Sequential)] struct Key { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct Mouse { public int x, y; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct Either { [FieldOffset(0)] public Key key; [FieldOffset(0)] public Mouse mouse; }
  [StructLayout(LayoutKind.Sequential)] struct Input { public uint type; public Either u; }

  [StructLayout(LayoutKind.Sequential)] struct Gui { public int size, flags; public IntPtr active, focus, capture, menu, move, caret; public int l, t, r, b; }
  [DllImport("user32.dll")] static extern bool GetGUIThreadInfo(uint thread, ref Gui g);
  /// Contrôle qui a le clavier dans cette fenêtre.
  public static IntPtr Focus(IntPtr w) {
    uint p; var g = new Gui { size = Marshal.SizeOf(typeof(Gui)) };
    return GetGUIThreadInfo(GetWindowThreadProcessId(w, out p), ref g) ? g.focus : IntPtr.Zero;
  }
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr w, int i);
  /// Champ de texte ordinaire de Windows, que l'accessibilité présente parfois comme un simple cadre.
  public static string Field(IntPtr f) {
    if (!System.Text.RegularExpressions.Regex.IsMatch(Class(f), @"(^|\.)(edit|richedit\w*|scintilla)(\.|$)", System.Text.RegularExpressions.RegexOptions.IgnoreCase)) return "";
    if (Class(f).ToLowerInvariant() == "scintilla") return "field";
    int style = GetWindowLong(f, -16);
    return (style & 0x20) != 0 ? "password" : (style & 0x800) != 0 ? "readonly" : "field";
  }
  public static string Title(IntPtr w) { var s = new StringBuilder(512); GetWindowText(w, s, 512); return s.ToString(); }
  public static string Class(IntPtr w) { var s = new StringBuilder(256); GetClassName(w, s, 256); return s.ToString(); }
  public static uint Pid(IntPtr w) { uint p; GetWindowThreadProcessId(w, out p); return p; }

  /// Fenêtres visibles, de la plus proche à la plus lointaine.
  public static List<IntPtr> Windows() {
    var all = new List<IntPtr>();
    EnumWindows((w, p) => {
      int cloaked;
      DwmGetWindowAttribute(w, 14, out cloaked, 4);
      if (IsWindowVisible(w) && cloaked == 0 && Title(w) != "") all.Add(w);
      return true;
    }, IntPtr.Zero);
    return all;
  }
  public static bool Minimised(IntPtr w) { return IsIconic(w); }
  public static bool Front(IntPtr w) {
    if (IsIconic(w)) ShowWindow(w, 9);
    for (int i = 0; i < 20 && GetForegroundWindow() != w; i++) { SetForegroundWindow(w); System.Threading.Thread.Sleep(50); }
    return GetForegroundWindow() == w;
  }
  static Input Press(ushort vk, ushort scan, uint flags) {
    var i = new Input { type = 1 };
    i.u.key = new Key { vk = vk, scan = scan, flags = flags };
    return i;
  }
  static bool Send(params Input[] all) { return SendInput((uint)all.Length, all, Marshal.SizeOf(typeof(Input))) == all.Length; }
  /// Caractère par caractère, tant que la même fenêtre reste devant.
  public static bool Type(IntPtr w, string text) {
    foreach (char c in text) {
      if (GetForegroundWindow() != w || !Send(Press(0, c, 4), Press(0, c, 6))) return false;
      System.Threading.Thread.Sleep(4);
    }
    return true;
  }
  public static bool Paste(IntPtr w) {
    return GetForegroundWindow() == w && Send(Press(0x11, 0, 0), Press(0x56, 0, 0), Press(0x56, 0, 2), Press(0x11, 0, 2));
  }
}
'@

function Describe($w) {
  $id = [Pc]::Pid($w)
  $process = Get-Process -Id $id -ErrorAction SilentlyContinue
  # Sans droit de lire son chemin, le programme tourne en administrateur ou appartient à Windows.
  @{ id = [string][long]$w; pid = [long]$id; title = [Pc]::Title($w); class = [Pc]::Class($w); process = [string]$process.ProcessName; open = [bool]$process.Path; minimised = [Pc]::Minimised($w) }
}

if ($ask.do -eq 'windows') { Answer @{ windows = @([Pc]::Windows() | ForEach-Object { Describe $_ }) } }

if ($ask.do -eq 'type') {
  $w = [IntPtr][long]$ask.id
  if ([Pc]::Pid($w) -ne $ask.pid -or [Pc]::Title($w) -ne $ask.title) { Refuse 'La fenêtre a changé entre-temps : rien n''a été saisi.' }
  if (-not [Pc]::Front($w)) { Refuse 'La fenêtre n''est pas passée devant : rien n''a été saisi.' }

  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, System.Windows.Forms
  $auto = [System.Windows.Automation.AutomationElement]
  $browser = [Pc]::Class($w) -match '^(Chrome_WidgetWin|Mozilla)'
  $has = New-Object System.Windows.Automation.PropertyCondition ($auto::HasKeyboardFocusProperty, $true)
  $root = $auto::FromHandle($w)
  # Une fenêtre à peine ouverte, ou un navigateur, met parfois quelques secondes à décrire son champ.
  $kind = ''
  for ($i = 0; $i -lt 16; $i++) {
    Start-Sleep -Milliseconds 400
    if ([Pc]::GetForegroundWindow() -ne $w) { Refuse 'La fenêtre n''était plus devant : rien n''a été saisi.' }
    $plain = [Pc]::Field([Pc]::Focus($w))
    if ($plain -eq 'password') { Refuse 'C''est un champ de mot de passe : Aira n''y écrit jamais.' }
    if ($plain -eq 'readonly') { Refuse 'Ce champ est en lecture seule : rien n''a été saisi.' }
    $seen = @()
    try { $seen += $auto::FocusedElement.Current } catch {}
    try { $seen += $auto::FromHandle([Pc]::Focus($w)).Current } catch {}
    if ($i -gt 1) { try { $seen += @($root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $has) | ForEach-Object { $_.Current }) } catch {} }
    foreach ($now in $seen) {
      if ($now.IsPassword) { Refuse 'C''est un champ de mot de passe : Aira n''y écrit jamais.' }
      if ("$($now.Name) $($now.ClassName) $($now.AutomationId)" -match 'terminal|xterm|console') { Refuse 'C''est un terminal : Aira n''y écrit jamais.' }
    }
    # Dans un navigateur, « Document » est la page entière : le champ réel n'est pas encore connu.
    $kinds = @($seen | ForEach-Object { $_.ControlType.ProgrammaticName })
    $kind = @($kinds | Where-Object { $_ -eq 'ControlType.Edit' -or (-not $browser -and $_ -eq 'ControlType.Document') })[0]
    if ($plain) { $kind = $plain }
    if ($kind) { break }
  }
  if (-not $kind) { Refuse "Aucun champ de texte n'est sélectionné dans cette fenêtre. L'utilisateur doit d'abord cliquer dedans." }

  $text = [string]$ask.text
  if ($text.Length -le 200 -and $text -notmatch "[`n`t]") {
    if (-not [Pc]::Type($w, $text)) { Refuse 'La saisie s''est arrêtée en route : la fenêtre n''était plus devant.' }
    Answer @{ done = $true }
  }
  # Collé plutôt que tapé : un retour à la ligne n'y vaut pas la touche Entrée. Le presse-papiers est rendu ensuite.
  $clip = [System.Windows.Forms.Clipboard]
  $before = $null
  if ($clip::ContainsText()) { $before = $clip::GetText() } elseif ($clip::ContainsImage()) { $before = $clip::GetImage() }
  $data = New-Object System.Windows.Forms.DataObject
  $data.SetData([System.Windows.Forms.DataFormats]::UnicodeText, $text.Replace("`n", "`r`n"))
  $data.SetData('ExcludeClipboardContentFromMonitorProcessing', (New-Object IO.MemoryStream (, [byte[]](1, 0, 0, 0))))
  $clip::SetDataObject($data, $true, 10, 50)
  $sent = [Pc]::Paste($w)
  Start-Sleep -Milliseconds 700
  if ($before -is [string]) { $clip::SetText($before) } elseif ($before) { $clip::SetImage($before) } else { $clip::Clear() }
  if (-not $sent) { Refuse 'La fenêtre n''était plus devant : rien n''a été saisi.' }
  Answer @{ done = $true }
}
