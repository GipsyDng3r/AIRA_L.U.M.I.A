/** Mise à jour depuis une ancienne version installée, sur un vrai Windows. AIRA_AVANT et AIRA_APRES donnent les deux installateurs. */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { _electron, type Page } from "playwright";
import { expect, it } from "vitest";
import { startServer } from "./fake-server";

const { AIRA_AVANT: before, AIRA_APRES: after, LOCALAPPDATA = "", APPDATA = "" } = process.env;

it.runIf(before && after)("remplace la version « ORIA » sans rien perdre", async () => {
  const ps = (command: string) => execFileSync("powershell", ["-NoProfile", "-Command", command], { timeout: 180_000 }).toString().trim();
  const install = (setup: string) => ps(`Start-Process -Wait '${setup}' /S`);
  const programs = join(LOCALAPPDATA, "Programs");
  const [oldExe, newExe] = ["oria-desktop", "aira-desktop"].map((d) => join(programs, d, "Aira.exe")) as [string, string];
  const [oldData, newData] = [join(APPDATA, "ORIA"), join(APPDATA, "Aira")];
  const open = async (exe: string) => {
    const app = await _electron.launch({ executablePath: exe });
    for (;;) {
      const chat = app.windows().find((w) => w.url().includes("chat.html"));
      if (chat) return { app, chat };
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const call = (page: Page, bridge: string, name: string, ...args: unknown[]) =>
    page.evaluate(([b, n, a]) => (window as unknown as Record<string, { call: (...x: unknown[]) => Promise<unknown> }>)[b as string]!.call(n, ...(a as unknown[])), [bridge, name, args] as const);
  const startup = () => ps("(Get-Item 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').Property | ForEach-Object { \"$_ = $((Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run').$_)\" }").split(/\r?\n/).filter((l) => /aira|oria/i.test(l));
  const server = await startServer();
  try {
    install(before!);
    let { app, chat } = await open(oldExe);
    await call(chat, "oria", "connect", server.url);
    await call(chat, "oria", "login", "a@b.fr", "motdepasse1");
    await call(chat, "oria", "settings", { autostart: true, voice: false, city: "Nîmes", outfit: "grise" });
    await app.close();
    const saved = JSON.parse(readFileSync(join(oldData, "oria.json"), "utf8"));
    expect(saved.session).toBeTruthy();
    writeFileSync(join(oldData, "oria.json"), JSON.stringify({ ...saved, notes: [{ id: "n", app: "Blender", text: "F12 calcule l'image." }] }));
    console.log("avant", startup());
    expect(startup()).toHaveLength(1);

    // Aira est ouverte pendant la mise à jour, comme chez quelqu'un.
    ps(`Start-Process '${oldExe}'`);
    await new Promise((r) => setTimeout(r, 10_000));
    install(after!);
    expect(existsSync(newExe)).toBe(true);
    expect(existsSync(oldExe)).toBe(false);
    const entries = ps("Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' | Where-Object { $_.DisplayName -match 'aira|oria' } | ForEach-Object { \"$($_.DisplayName) | $($_.UninstallString)\" }");
    const links = ps("$s = New-Object -ComObject WScript.Shell; Get-ChildItem \"$env:APPDATA\\Microsoft\\Windows\\Start Menu\", ([Environment]::GetFolderPath('Desktop')) -Recurse -Filter *.lnk | ForEach-Object { $s.CreateShortcut($_.FullName).TargetPath } | Where-Object { $_ -match 'aira|oria' }");
    console.log("après", entries, links);
    expect(entries.split(/\r?\n/)).toHaveLength(1);
    expect(entries).toContain("aira-desktop");
    expect(links).toContain("aira-desktop");
    expect(links).not.toContain("oria-desktop");

    ({ app, chat } = await open(newExe));
    const state = async () => (await call(chat, "aira", "state")) as { phase: string; settings: Record<string, unknown> };
    await expect.poll(async () => (await state()).phase, { timeout: 30_000 }).toBe("ready");
    expect((await state()).settings).toMatchObject({ autostart: true, voice: false, city: "Nîmes", outfit: "robe" });
    await expect.poll(() => server.notes.map((n) => n.app), { timeout: 15_000 }).toEqual(["Blender"]);
    expect(existsSync(oldData)).toBe(false);
    expect(existsSync(join(newData, "aira.json"))).toBe(true);
    console.log("démarrage", startup());
    expect(startup()).toHaveLength(1);
    expect(startup()[0]).toContain("aira-desktop");
    await app.close();
  } finally {
    server.close();
    ps("Get-Process Aira -ErrorAction SilentlyContinue | Stop-Process -Force; exit 0");
  }
}, 400_000);
