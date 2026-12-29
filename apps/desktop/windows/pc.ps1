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

$code = @'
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
  public static void Escape() { Send(Press(0x1B, 0, 0), Press(0x1B, 0, 2)); }
  [DllImport("user32.dll")] static extern IntPtr SendMessageTimeout(IntPtr w, uint m, IntPtr a, IntPtr b, uint how, uint wait, out IntPtr result);
  /// Sélectionne tout le champ. Les champs classiques ignorent souvent Ctrl + A : on le leur demande directement.
  public static bool All(IntPtr w) {
    IntPtr f = Focus(w), done;
    if (Field(f) == "field" && Class(f).ToLowerInvariant() != "scintilla") return GetForegroundWindow() == w && SendMessageTimeout(f, 0xB1, IntPtr.Zero, new IntPtr(-1), 2, 1000, out done) != IntPtr.Zero;
    return GetForegroundWindow() == w && Send(Press(0x11, 0, 0), Press(0x41, 0, 0), Press(0x41, 0, 2), Press(0x11, 0, 2));
  }
  public static bool Paste(IntPtr w) {
    return GetForegroundWindow() == w && Send(Press(0x11, 0, 0), Press(0x56, 0, 0), Press(0x56, 0, 2), Press(0x11, 0, 2));
  }
}
'@

$look = $ask.do -in 'look', 'act'
if ($look) {
  # Seulement quand il faut lire une fenêtre : cette partie est plus longue à préparer.
  $code = $code.Replace('using System.Text;', "using System.Text;`nusing System.Drawing;`nusing System.Windows.Automation;") + @'

public class Item {
  public string id, type, name, value, state; public int x, y, w, h; public bool password, enabled;
}

/// Contenu d'une fenêtre, par l'accessibilité de Windows, et gestes de souris.
public static class Ui {
  delegate bool Each(IntPtr w, IntPtr p);
  [StructLayout(LayoutKind.Sequential)] public struct Box { public int l, t, r, b; }
  [StructLayout(LayoutKind.Sequential)] struct Spot { public int x, y; }
  [DllImport("user32.dll")] static extern bool EnumWindows(Each e, IntPtr p);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr w);
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr c);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr w, out Box b);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr w, int a, out Box b, int size);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr w, IntPtr dc, uint how);
  [DllImport("user32.dll")] static extern IntPtr WindowFromPoint(Spot s);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern bool GetCursorPos(out Spot s);
  [DllImport("user32.dll")] static extern void mouse_event(uint how, int x, int y, int data, IntPtr extra);

  /// Coordonnées en pixels réels, quel que soit l'agrandissement de l'écran.
  public static void Aware() { SetProcessDpiAwarenessContext(new IntPtr(-4)); }
  /// Décrit aussi les commandes classiques de Windows. Dans un fil à part : .NET cherche qui l'appelle, et échoue sinon
  /// devant le code que PowerShell fabrique en mémoire. Tout ne serait alors que de simples cadres.
  public static void Classic() {
    var t = new System.Threading.Thread(() => {
      try { ClientSettings.RegisterClientSideProviderAssembly(new System.Reflection.AssemblyName("UIAutomationClientsideProviders, Version=4.0.0.0, Culture=neutral, PublicKeyToken=31bf3856ad364e35")); } catch {}
    });
    t.Start();
    t.Join();
  }

  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr w, uint how);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr w, uint how);
  [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr w);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr w, int i);

  /// Boîte de dialogue que cette fenêtre vient d'ouvrir, sinon la fenêtre elle-même.
  public static IntPtr Follow(IntPtr main) {
    IntPtr f = Pc.GetForegroundWindow();
    if (f != main && Pc.Title(f) != "" && GetAncestor(f, 3) == main) return f;
    IntPtr dialog = IsWindowEnabled(main) ? IntPtr.Zero : GetWindow(main, 6);
    return dialog != IntPtr.Zero && IsWindowVisible(dialog) ? dialog : main;
  }
  /// La fenêtre, puis ses menus et ses listes déroulantes, qui sont des fenêtres du même programme.
  static List<IntPtr> Parts(IntPtr main) {
    var all = new List<IntPtr> { main };
    uint pid = Pc.Pid(main);
    EnumWindows((w, p) => {
      Box b;
      if (w != main && IsWindowVisible(w) && all.Count < 5 && (GetAncestor(w, 3) == main || (Pc.Pid(w) == pid && (GetWindowLong(w, -16) & 0xC00000) != 0xC00000 && Pc.Title(w) == "")) && GetWindowRect(w, out b) && b.r - b.l > 8 && b.b - b.t > 8) all.Add(w);
      return true;
    }, IntPtr.Zero);
    return all;
  }
  static string Short(string s, int n) {
    s = System.Text.RegularExpressions.Regex.Replace(s ?? "", @"\s+", " ").Trim();
    return s.Length > n ? s.Substring(0, n) + "…" : s;
  }
  static object Known(AutomationElement e, AutomationProperty p) {
    try { object v = e.GetCachedPropertyValue(p, true); return v == AutomationElement.NotSupported ? null : v; } catch { return null; }
  }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern IntPtr SendMessageTimeout(IntPtr w, uint m, IntPtr size, StringBuilder text, uint how, uint wait, out IntPtr result);
  /// Choix affiché par une liste déroulante qui ne le donne pas comme une valeur.
  static string Chosen(AutomationElement e) {
    try {
      object p;
      if (e.TryGetCurrentPattern(SelectionPattern.Pattern, out p)) {
        var all = ((SelectionPattern)p).Current.GetSelection();
        if (all.Length == 1 && all[0].Current.Name != "") return all[0].Current.Name;
      }
      int w = e.Current.NativeWindowHandle;
      if (w == 0) return "";
      var text = new StringBuilder(400);
      IntPtr done;
      SendMessageTimeout(new IntPtr(w), 0xD, new IntPtr(text.Capacity), text, 2, 300, out done);
      return text.ToString();
    } catch { return ""; }
  }
  static Item Describe(AutomationElement e) {
    var c = e.Cached;
    var r = c.BoundingRectangle;
    if (r.IsEmpty || r.Width < 2 || r.Height < 2) return null;
    var i = new Item {
      id = string.Join(".", Array.ConvertAll(e.GetCachedPropertyValue(AutomationElement.RuntimeIdProperty) as int[] ?? new int[0], n => n.ToString())),
      type = c.ControlType == null ? "Custom" : c.ControlType.ProgrammaticName.Replace("ControlType.", ""),
      name = Short(c.Name, 160), value = "", state = "", password = c.IsPassword, enabled = c.IsEnabled,
      x = (int)r.X, y = (int)r.Y, w = (int)r.Width, h = (int)r.Height
    };
    if (i.password) return i;
    object v = Known(e, ValuePattern.ValueProperty) ?? Known(e, RangeValuePattern.ValueProperty);
    if (v != null) i.value = Short(v.ToString(), 300);
    else if (i.type == "ComboBox") i.value = Short(Chosen(e), 300);
    object t = Known(e, TogglePattern.ToggleStateProperty);
    if (t != null) i.state = (ToggleState)t == ToggleState.On ? "on" : (ToggleState)t == ToggleState.Off ? "off" : "mixed";
    object s = Known(e, SelectionItemPattern.IsSelectedProperty);
    if (t == null && s != null) i.state = (bool)s ? "selected" : "";
    object x = Known(e, ExpandCollapsePattern.ExpandCollapseStateProperty);
    if (i.state == "" && x != null && (ExpandCollapseState)x != ExpandCollapseState.LeafNode) i.state = (ExpandCollapseState)x == ExpandCollapseState.Collapsed ? "collapsed" : "expanded";
    return i;
  }
  static CacheRequest Cache() {
    var c = new CacheRequest();
    foreach (var p in new[] { AutomationElement.NameProperty, AutomationElement.ControlTypeProperty, AutomationElement.BoundingRectangleProperty, AutomationElement.IsPasswordProperty,
      AutomationElement.IsEnabledProperty, AutomationElement.RuntimeIdProperty, ValuePattern.ValueProperty, RangeValuePattern.ValueProperty, TogglePattern.ToggleStateProperty,
      SelectionItemPattern.IsSelectedProperty, ExpandCollapsePattern.ExpandCollapseStateProperty }) c.Add(p);
    return c;
  }
  public static List<Item> Read(IntPtr main) {
    var items = new List<Item>();
    var seen = new HashSet<string>();
    var shown = new AndCondition(Automation.ControlViewCondition, new PropertyCondition(AutomationElement.IsOffscreenProperty, false));
    foreach (var w in Parts(main)) {
      try {
        using (Cache().Activate())
          foreach (AutomationElement e in AutomationElement.FromHandle(w).FindAll(TreeScope.Descendants, shown)) {
            var i = Describe(e);
            if (i != null && seen.Add(i.id == "" ? i.type + i.name + i.x + "," + i.y : i.id)) items.Add(i);
            if (items.Count >= 1500) return items;
          }
      } catch (ElementNotAvailableException) {}
    }
    return items;
  }
  public static Item At(int x, int y) {
    using (Cache().Activate()) return Describe(AutomationElement.FromPoint(new System.Windows.Point(x, y)));
  }
  /// Ce point montre-t-il bien ce programme, et non une fenêtre posée devant ?
  public static bool Over(IntPtr main, int x, int y) { return Parts(main).Contains(GetAncestor(WindowFromPoint(new Spot { x = x, y = y }), 2)); }

  /// Le pointeur glisse jusqu'à la cible : on voit ce qu'elle fait. Bouger la souris l'arrête.
  public static bool Move(int x, int y) {
    Spot from, now;
    GetCursorPos(out from);
    for (int i = 1; i <= 18; i++) {
      double k = i / 18.0; k = k * k * (3 - 2 * k);
      int a = from.x + (int)((x - from.x) * k), b = from.y + (int)((y - from.y) * k);
      SetCursorPos(a, b);
      System.Threading.Thread.Sleep(14);
      GetCursorPos(out now);
      if (Math.Abs(now.x - a) > 12 || Math.Abs(now.y - b) > 12) return false;
    }
    return true;
  }
  public static void Click() { mouse_event(2, 0, 0, 0, IntPtr.Zero); mouse_event(4, 0, 0, 0, IntPtr.Zero); }
  public static void Wheel(int notches) {
    for (int i = 0; i < Math.Abs(notches); i++) { mouse_event(0x800, 0, 0, notches > 0 ? 120 : -120, IntPtr.Zero); System.Threading.Thread.Sleep(30); }
  }
  public static Box Frame(IntPtr w) {
    Box b;
    if (DwmGetWindowAttribute(w, 9, out b, 16) != 0) GetWindowRect(w, out b);
    return b;
  }
  static AutomationElement Find(IntPtr main, Condition c, Func<AutomationElement, bool> good) {
    foreach (var w in Parts(main))
      foreach (AutomationElement e in AutomationElement.FromHandle(w).FindAll(TreeScope.Descendants, c)) if (good(e)) return e;
    return null;
  }
  /// Curseur de réglage, comme un volume : la valeur est donnée directement.
  public static bool Slide(IntPtr main, string id, double value) {
    var e = Find(main, Condition.TrueCondition, x => string.Join(".", Array.ConvertAll(x.GetRuntimeId(), n => n.ToString())) == id);
    object p;
    if (e == null || !e.TryGetCurrentPattern(RangeValuePattern.Pattern, out p)) return false;
    var range = (RangeValuePattern)p;
    if (range.Current.IsReadOnly || value < range.Current.Minimum || value > range.Current.Maximum) return false;
    range.SetValue(value);
    return true;
  }
  /// Fait défiler une liste jusqu'à ce choix.
  public static void Reveal(IntPtr main, string name) {
    var e = Find(main, new PropertyCondition(AutomationElement.NameProperty, name), x => x.Current.ControlType == ControlType.ListItem);
    object p;
    if (e != null && e.TryGetCurrentPattern(ScrollItemPattern.Pattern, out p)) ((ScrollItemPattern)p).ScrollIntoView();
  }
  /// Image de cette fenêtre seule : ni les autres fenêtres, ni le bureau.
  public static string Picture(IntPtr w, int max, List<Item> items, out double scale) {
    Box all; GetWindowRect(w, out all);
    Box b = Frame(w);
    scale = Math.Min(1.0, (double)max / Math.Max(b.r - b.l, b.b - b.t));
    using (var whole = new Bitmap(all.r - all.l, all.b - all.t)) {
      using (var g = Graphics.FromImage(whole)) {
        IntPtr dc = g.GetHdc();
        bool ok = PrintWindow(w, dc, 2);
        g.ReleaseHdc(dc);
        if (!ok) return "";
        // Un mot de passe rendu lisible par l'application ne doit pas partir avec l'image.
        foreach (var i in items) if (i.password) g.FillRectangle(Brushes.Black, i.x - all.l, i.y - all.t, i.w, i.h);
      }
      using (var small = new Bitmap(Math.Max(1, (int)((b.r - b.l) * scale)), Math.Max(1, (int)((b.b - b.t) * scale)))) {
        using (var g = Graphics.FromImage(small)) {
          g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
          g.DrawImage(whole, new Rectangle(0, 0, small.Width, small.Height), new Rectangle(b.l - all.l, b.t - all.t, b.r - b.l, b.b - b.t), GraphicsUnit.Pixel);
        }
        using (var m = new System.IO.MemoryStream()) { small.Save(m, System.Drawing.Imaging.ImageFormat.Jpeg); return Convert.ToBase64String(m.ToArray()); }
      }
    }
  }
}
'@
  Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase, System.Drawing
  Add-Type -TypeDefinition $code -ReferencedAssemblies UIAutomationClient, UIAutomationTypes, WindowsBase, System.Drawing
  [Ui]::Aware()
  [Ui]::Classic()
} else { Add-Type -TypeDefinition $code }


function Describe($w) {
  $id = [Pc]::Pid($w)
  $process = Get-Process -Id $id -ErrorAction SilentlyContinue
  # Sans droit de lire son chemin, le programme tourne en administrateur ou appartient à Windows.
  @{ id = [string][long]$w; pid = [long]$id; title = [Pc]::Title($w); class = [Pc]::Class($w); process = [string]$process.ProcessName; open = [bool]$process.Path; minimised = [Pc]::Minimised($w) }
}

if ($ask.do -eq 'windows') { Answer @{ windows = @([Pc]::Windows() | ForEach-Object { Describe $_ }) } }

if ($look) {
  $w = [IntPtr][long]$ask.id
  if ([Pc]::Pid($w) -ne $ask.pid) { Refuse 'La fenêtre n''est plus ouverte.' }
  $w = [Ui]::Follow($w)
  if (-not [Pc]::Front($w)) { Refuse 'La fenêtre n''est pas passée devant.' }
}

# Ce que montre la fenêtre, avec son image si elle est demandée. Une boîte de dialogue ouverte entre-temps prend sa place.
function Show {
  $script:w = [Ui]::Follow($w)
  $scale = 1.0
  $items = [Ui]::Read($w)
  # Certaines applications ne se décrivent qu'une fois interrogées.
  if ($items.Count -lt 8) { Start-Sleep -Milliseconds 1200; $items = [Ui]::Read($w) }
  $box = [Ui]::Frame($w)
  $answer = @{ window = (Describe $w); left = $box.l; top = $box.t; width = $box.r - $box.l; height = $box.b - $box.t; scale = $scale; items = @($items) }
  if ($ask.point) { $answer.at = [Ui]::At([int]$ask.point.x, [int]$ask.point.y) }
  if ($ask.picture) { $answer.picture = [Ui]::Picture($w, 1400, $items, [ref]$scale); $answer.scale = $scale }
  Answer $answer
}
function Press($x, $y) {
  if (-not [Ui]::Over($w, $x, $y)) { Refuse 'Une autre fenêtre couvre cet endroit.' }
  if (-not [Ui]::Move($x, $y)) { Refuse 'L''utilisateur a repris la souris : arrête-toi et demande-lui s''il veut continuer.' }
}
function Choice {
  foreach ($i in [Ui]::Read($w)) { if ($i.type -in 'ListItem', 'MenuItem' -and $i.name -eq $ask.text -and $i.id -ne $ask.target.id) { return $i } }
}

function Finish {
  if ($ask.do -eq 'act') { Start-Sleep -Milliseconds 300; Show }
  Answer @{ done = $true }
}

if ($ask.do -eq 'look') { Show }

# Un geste, sur un élément retrouvé tel qu'il a été montré, ou sur un point de l'image.
if ($ask.do -eq 'act') {
  $now = $null
  if ($ask.target) {
    foreach ($i in [Ui]::Read($w)) { if ($i.id -eq $ask.target.id -and $i.type -eq $ask.target.type -and $i.name -eq $ask.target.name) { $now = $i; break } }
    if (-not $now -and $ask.gesture -ne 'choose') { Refuse 'Cet élément n''est plus là : regarde à nouveau la fenêtre.' }
    if ($now -and -not $now.enabled) { Refuse 'Cet élément est grisé.' }
    if ($now) { $x = $now.x + [int]($now.w / 2); $y = $now.y + [int]($now.h / 2) }
  } else {
    $x = [int]$ask.x; $y = [int]$ask.y
    if ($ask.gesture -ne 'scroll') {
      $now = [Ui]::At($x, $y)
      if ("$($now.type) $($now.name)" -ne $ask.expect) { Refuse 'L''endroit a changé entre-temps : regarde à nouveau la fenêtre.' }
    }
  }
  if ($now -and $now.password) { Refuse 'C''est un champ de mot de passe : Aira n''y touche jamais.' }
  if ($ask.gesture -eq 'fill' -and $now.type -eq 'Slider') {
    $value = 0.0
    if (-not [double]::TryParse($ask.text.Replace(',', '.').Trim(' ', '%'), [Globalization.NumberStyles]::Float, [Globalization.CultureInfo]::InvariantCulture, [ref]$value)) { Refuse 'Ce curseur attend un nombre.' }
    if (-not [Ui]::Slide($w, $now.id, $value)) { Refuse 'Ce curseur n''accepte pas cette valeur.' }
    Start-Sleep -Milliseconds 400
    Show
  }
  if ($ask.gesture -eq 'choose') {
    $entry = Choice
    if (-not $entry) {
      if (-not $now) { Refuse 'Cette liste n''est plus là : regarde à nouveau la fenêtre.' }
      Press $x $y
      [Ui]::Click()
      Start-Sleep -Milliseconds 700
      $entry = Choice
      if (-not $entry) { [Ui]::Reveal($w, $ask.text); Start-Sleep -Milliseconds 300; $entry = Choice }
    }
    if (-not $entry) { [Pc]::Escape(); Refuse 'Ce choix n''est pas dans la liste. Ouvre-la avec click pour lire les choix.' }
    if (-not $entry.enabled) { [Pc]::Escape(); Refuse 'Ce choix est grisé.' }
    $x = $entry.x + [int]($entry.w / 2); $y = $entry.y + [int]($entry.h / 2)
  }
  Press $x $y
  if ($ask.gesture -eq 'scroll') { [Ui]::Wheel([int]$ask.notches) } else { [Ui]::Click() }
  Start-Sleep -Milliseconds 700
  if ($ask.gesture -ne 'fill') { Show }
}

if ($ask.do -eq 'type' -or $ask.gesture -eq 'fill') {
  if ($ask.do -eq 'type') { $w = [IntPtr][long]$ask.id }
  if ($ask.do -eq 'type' -and ([Pc]::Pid($w) -ne $ask.pid -or [Pc]::Title($w) -ne $ask.title)) { Refuse 'La fenêtre a changé entre-temps : rien n''a été saisi.' }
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
  # Remplacer la valeur d'un champ : tout ce qu'il contient est d'abord sélectionné.
  if ($ask.gesture -eq 'fill' -and -not [Pc]::All($w)) { Refuse 'La fenêtre n''était plus devant : rien n''a été saisi.' }
  if ($text.Length -le 200 -and $text -notmatch "[`n`t]") {
    if (-not [Pc]::Type($w, $text)) { Refuse 'La saisie s''est arrêtée en route : la fenêtre n''était plus devant.' }
    Finish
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
  Finish
}
