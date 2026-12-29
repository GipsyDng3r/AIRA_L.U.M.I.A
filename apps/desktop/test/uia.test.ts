/** Lecture d'une vraie fenêtre, sans le compagnon : seulement sous Windows. */
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { findWindow, run, setupWindows } from "../src/main/windows";

it.runIf(process.platform === "win32")("lit le contenu d'une fenêtre", async () => {
  const folder = mkdtempSync(join(tmpdir(), "aira-lecture-"));
  const exe = join(folder, "lecture-aira.exe");
  const ps = (command: string) => execFileSync("powershell", ["-NoProfile", "-Command", command], { timeout: 60_000 }).toString();
  ps(`Add-Type -Path '${join(process.cwd(), "test", "reglages.cs")}' -ReferencedAssemblies System.Windows.Forms, System.Drawing -OutputType WindowsApplication -OutputAssembly '${exe}'; Start-Process '${exe}' -ArgumentList '"${join(folder, "r.txt")}"'`);
  try {
    setupWindows(join(process.cwd(), "windows", "pc.ps1"));
    const pane = await findWindow("Essai Aira", () => [], new AbortController().signal);
    const view = await run<{ items: { type: string; name: string }[] }>({ do: "look", id: pane.id, pid: pane.pid });
    const names = view.items.map((i) => `${i.type} ${i.name}`);
    if (!names.includes("Text Rien à régler ici"))
      console.log(names, ps(`
        Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
        $A = [System.Windows.Automation.AutomationElement]; $T = [System.Windows.Automation.TreeScope]; $C = [System.Windows.Automation.Condition]::TrueCondition
        function Try-It($n) { try { $l = $A::FromHandle([IntPtr]${pane.id}).FindAll($T::Descendants, $C); "$n : $($l.Count)"; foreach ($e in $l) { "  $($e.Current.ControlType.ProgrammaticName) | $($e.Current.Name) | off=$($e.Current.IsOffscreen)" } } catch { "$n : $_" } }
        $m = Add-Type -AssemblyName UIAutomationClientsideProviders -PassThru -ErrorAction SilentlyContinue; $m | ForEach-Object { $_.FullName } | Select-Object -First 30
        [AppDomain]::CurrentDomain.GetAssemblies() | Where-Object { $_.FullName -match 'UIAuto' } | ForEach-Object { $_.FullName }
        try { [System.Windows.Automation.ClientSettings]::RegisterClientSideProviderAssembly(([AppDomain]::CurrentDomain.GetAssemblies() | Where-Object { $_.GetName().Name -eq 'UIAutomationClientsideProviders' }).GetName()); 'ok' } catch { "enregistrement : $_" }
        Try-It 'avec'`));
    expect(names).toContain("Text Rien à régler ici");
    expect(names).toContain("TabItem Audio");
  } finally {
    ps("Get-Process lecture-aira -ErrorAction SilentlyContinue | Stop-Process -Force; exit 0");
  }
}, 120_000);
