import { defineConfig } from "@playwright/test";

/** Parcours complets contre le vrai serveur ; seul OpenRouter est simulé. Voir scripts/e2e.sh. */
export default defineConfig({
  testDir: "e2e",
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  use: {
    baseURL: "http://localhost:4173",
    channel: "chrome",
    locale: "fr-FR",
    timezoneId: "Europe/Paris",
    trace: "retain-on-failure",
    launchOptions: { args: ["--no-sandbox"] },
  },
});
