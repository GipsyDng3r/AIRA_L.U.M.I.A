import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const API = "http://localhost:8010";
const EMAIL = "ada@example.com";
const PASSWORD = "mot-de-passe-solide";
const shots = process.env.SHOTS_DIR;
const shot = async (page: Page, name: string) => {
  if (!shots) return;
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${shots}/${name}.png` });
};

test.describe.configure({ mode: "serial" });

let page: Page;
const errors: string[] = [];
test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1360, height: 860 } });
  // Le prototype de test provoque exprès une erreur et des accès interdits : ils prouvent l'isolement de l'aperçu.
  page.on("pageerror", (e) => !e.message.startsWith("fonctionInconnue") && errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && /Content Security Policy|Warning:/.test(m.text()) && !/apercu\.html$/.test(m.location().url) && !m.text().includes("/api/v1/health")) errors.push(m.text());
  });
});
test.afterAll(() => page.close());

const go = async (name: string) => {
  const link = page.getByRole("navigation", { name: "Navigation principale" }).getByRole("link", { name });
  await link.click();
  // La page précédente reste affichée un instant : y écrire trop tôt perdrait la saisie.
  await expect(link).toHaveAttribute("aria-current", "page");
};
const ask = async (text: string) => {
  await page.getByLabel("Ta demande").fill(text);
  await page.getByRole("button", { name: "Envoyer" }).click();
};

test("premier lancement : serveur puis compte administrateur", async () => {
  await page.goto("/");
  await page.getByLabel("Adresse d'Aira Server").fill("localhost:1");
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByRole("alert")).toContainText("Aucun serveur Aira ne répond");
  await page.getByLabel("Adresse d'Aira Server").fill(API);
  await page.getByRole("button", { name: "Continuer" }).click();
  await expect(page.getByRole("heading", { name: "Créer le compte administrateur" })).toBeVisible();
  await shot(page, "01-compte");
  await page.getByLabel("Nom affiché").fill("Ada");
  await page.getByLabel("Adresse e-mail").fill(EMAIL);
  await page.getByLabel("Mot de passe").fill(PASSWORD);
  await page.getByRole("button", { name: "Créer le compte" }).click();
  await expect(page.getByText("Aucun modèle n'est disponible pour l'instant")).toBeVisible();
  await shot(page, "02-accueil-sans-modele");
});

test("clé OpenRouter : refusée si fausse, puis catalogue chargé", async () => {
  await page.getByRole("link", { name: "Configurer les modèles" }).click();
  await page.getByRole("button", { name: "Ajouter une clé" }).first().click();
  await page.getByLabel("Clé d'API").fill("mauvaise-cle");
  await page.getByRole("button", { name: "Enregistrer et vérifier" }).click();
  await expect(page.getByText(/OpenRouter : .*refusée/)).toBeVisible();
  await page.getByLabel("Clé d'API").fill("cle-de-demonstration");
  await page.getByRole("button", { name: "Enregistrer et vérifier" }).click();
  await expect(page.getByText("moyen/polyvalent", { exact: true })).toBeVisible();
  await page.getByLabel("Demande à tester").fill("Corrige cette fonction Python");
  await page.getByRole("button", { name: "Voir le choix" }).click();
  await expect(page.getByText(/pour une demande/)).toBeVisible();
  await shot(page, "03-modeles");
});

test("fichier créé par Aira : joint, téléchargé et retrouvé dans la bibliothèque", async () => {
  await go("Nouvelle conversation");
  await ask("Fais-moi un budget en Excel");
  await expect(page.getByText("Ton budget est prêt")).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Télécharger budget.xlsx" }).click()]);
  expect(file.suggestedFilename()).toBe("budget.xlsx");
  // Un classeur Excel est une archive zip : ses premiers octets le prouvent.
  expect(readFileSync(await file.path()).subarray(0, 2).toString()).toBe("PK");
  await shot(page, "04-fichier");
  await go("Bibliothèque documentaire");
  await expect(page.getByRole("button", { name: "Télécharger budget.xlsx" })).toBeVisible();
  await go("Nouvelle conversation");
  await page.getByRole("button", { name: "Faire un tableau Excel" }).click();
  await expect(page.getByLabel("Ta demande")).toHaveValue("Fais-moi un tableau Excel de ");
});

test("image dessinée par Aira : affichée, agrandie, enregistrée et conservée", async () => {
  await go("Nouvelle conversation");
  await page.getByRole("button", { name: "Faire rire Aira" }).click();
  await page.getByRole("button", { name: "Dessiner une image" }).click();
  await expect(page.getByLabel("Ta demande")).toHaveValue("Dessine ");
  await ask("Dessine une waifu magicienne");
  await expect(page.getByText("Aira dessine…")).toBeVisible();
  await shot(page, "05-dessin-en-cours");
  await expect(page.getByText("Voici ta magicienne")).toBeVisible();
  const picture = page.getByRole("img", { name: "Mage aux anneaux" });
  await expect(picture).toBeVisible();
  const [file] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Télécharger Mage aux anneaux.webp" }).click()]);
  expect(file.suggestedFilename()).toBe("Mage aux anneaux.webp");
  await page.reload();
  await expect(picture).toBeVisible();
  await shot(page, "05-image");
  await page.getByRole("button", { name: "Agrandir Mage aux anneaux" }).click();
  await expect(page.getByRole("dialog", { name: "Mage aux anneaux" })).toBeVisible();
  await shot(page, "05-image-agrandie");
  await page.keyboard.press("Escape");
});

test("prototype : affiché dans un aperçu isolé, modifié, erreurs signalées", async ({ browser }) => {
  await go("Nouvelle conversation");
  await ask("Fais-moi un POC de compteur");
  const panel = page.getByRole("complementary", { name: "Aperçu" });
  const app = page.frameLocator("iframe");
  const counted = app.getByRole("button", { name: /^[1-9]\d* clic/ });
  // Chrome ignore parfois un clic envoyé dans les 100 ms qui suivent l'apparition d'un cadre isolé : on insiste, comme une personne.
  await expect(async () => {
    await app.getByRole("button", { name: /clic/ }).click();
    await expect(counted).toBeVisible({ timeout: 1000 });
  }).toPass();
  // Le code écrit par un modèle ne doit atteindre ni la session, ni la page, ni le réseau.
  await expect(app.locator("#i")).toHaveText("session ferme, page ferme, serveur ferme, image ferme");
  await expect(page.getByText("Voilà ton prototype")).toBeVisible();
  await expect(counted).toBeVisible(); // la fin de la réponse ne recharge pas la page
  await shot(page, "05-apercu");
  await panel.getByRole("tab", { name: "Code" }).click();
  await expect(panel.getByText("<h1>Compteur</h1>")).toBeVisible();
  await panel.getByRole("tab", { name: "Aperçu" }).click();

  await ask("Passe le fond en vert");
  await expect(panel.getByLabel("Version")).toHaveValue(/.+/);
  await expect(app.locator("body")).toHaveCSS("background-color", "rgb(15, 122, 74)");
  await expect(panel.getByRole("alert")).toContainText("fonctionInconnue");
  await expect(panel.getByRole("button", { name: "Corriger" })).toBeEnabled();
  await shot(page, "05-apercu-version-2");
  await panel.getByLabel("Version").selectOption({ label: "Version 1" });
  await expect(app.locator("body")).toHaveCSS("background-color", "rgb(74, 43, 194)");
  await expect(panel.getByRole("alert")).toHaveCount(0);

  // Hors d'un cadre isolé, la page d'aperçu n'exécute rien.
  const other = await browser.newPage();
  await other.goto(new URL("/apercu.html", page.url()).href);
  await other.evaluate(() => window.postMessage({ html: "<b>intrus</b>" }, "*"));
  await other.waitForTimeout(200);
  await expect(other.getByText("intrus")).toHaveCount(0);
  await other.close();

  await page.setViewportSize({ width: 412, height: 915 });
  await page.waitForTimeout(300);
  await shot(page, "05-apercu-telephone");
  await page.goBack();
  await expect(panel).toHaveCount(0);
  await page.getByRole("button", { name: "Voir compteur.html" }).last().click();
  await expect(panel).toBeVisible();
  await panel.getByRole("button", { name: "Fermer l'aperçu" }).click();
  await shot(page, "05-apercu-carte");
  await page.setViewportSize({ width: 1360, height: 860 });
});

test("conversation : streaming, modèle et coût affichés, conservée après rechargement", async () => {
  await go("Nouvelle conversation");
  await ask("Écris une fonction Python qui met au carré");
  await expect(page.getByText("Elle fonctionne aussi avec les nombres négatifs.")).toBeVisible();
  await expect(page.getByRole("button", { name: /0,0012.*confirmé/ })).toBeVisible();
  // Barre d'état d'un téléphone : le panneau ne doit pas passer dessous.
  await page.evaluate(() => document.documentElement.style.setProperty("--safe-area-inset-top", "48px"));
  await page.setViewportSize({ width: 400, height: 640 });
  await page.getByRole("button", { name: /confirmé.* s$/ }).click();
  await expect(page.getByText("Pourquoi ce modèle")).toBeVisible();
  await expect(page.getByText("Premier mot")).toBeVisible();
  await expect.poll(async () => (await page.getByRole("dialog").boundingBox())!.y).toBeGreaterThanOrEqual(56);
  await shot(page, "04-chat-telephone");
  await page.setViewportSize({ width: 1360, height: 860 });
  await shot(page, "04-chat");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.getByText("Elle fonctionne aussi avec les nombres négatifs.")).toBeVisible();
});

test("recherche Web : visible pendant la recherche, sources sous la réponse", async () => {
  await go("Nouvelle conversation");
  await ask("Quelle est la dernière version de Python ?");
  await expect(page.getByText("Aira cherche : dernière version stable de Python")).toBeVisible();
  await shot(page, "06-recherche");
  await expect(page.getByText("Python 3.15.3")).toBeVisible();
  await expect(page.getByRole("list", { name: "Sources Web" }).getByRole("link")).toHaveText(["python.org", "blog.python.org"]);
  await shot(page, "06-sources");
});

test("longue conversation : le début est résumé et le résumé se consulte", async () => {
  await go("Nouvelle conversation");
  await ask(`Règles de mon jeu de cartes : ${"chaque joueur pioche une carte puis en défausse une. ".repeat(1500)}`);
  await expect(page.getByText("Elle fonctionne aussi avec les nombres négatifs.")).toHaveCount(1);
  await ask("Et ensuite ?");
  await expect(page.getByText("Elle fonctionne aussi avec les nombres négatifs.")).toHaveCount(2);
  await ask("Quel papier choisir ?");
  await expect(page.getByText("Elle fonctionne aussi avec les nombres négatifs.")).toHaveCount(3);
  await page.getByText("Conversation résumée").click();
  await expect(page.getByText("un jeu de cartes, 54 cartes")).toBeVisible();
  await page.getByText("Conversation résumée").scrollIntoViewIfNeeded();
  await shot(page, "05-resume");
});

test("panne du fournisseur : message clair, sans perte de la question", async () => {
  await ask("PANNE simulée");
  await expect(page.getByRole("button", { name: "Réessayer" })).toBeVisible();
  await expect(page.getByText("PANNE simulée")).toHaveCount(1);
  await shot(page, "05-panne");
});

test("incognito : rien dans l'historique", async () => {
  await go("Nouvelle conversation");
  await page.getByRole("button", { name: /^Confidentialité/ }).click();
  await page.getByRole("button", { name: /^Incognito/ }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByText("Aira n'enregistre ni tes messages")).toBeVisible();
  await ask("Question très secrète");
  await expect(page.getByText("Elle fonctionne aussi avec les nombres négatifs.")).toBeVisible();
  await shot(page, "06-incognito");
  await go("Historique");
  await page.getByLabel("Chercher dans les titres et les messages").fill("secrète");
  await expect(page.getByText("Aucun résultat")).toBeVisible();
  await go("Nouvelle conversation");
  await page.getByRole("button", { name: "Effacer la session" }).click();
  await page.getByRole("button", { name: "Effacer", exact: true }).click();
  await expect(page.getByText("Question très secrète")).toHaveCount(0);
});

test("mode local proposé seulement s'il fonctionne", async () => {
  await page.getByRole("button", { name: /^Confidentialité/ }).click();
  await expect(page.getByRole("button", { name: /^100 % local/ })).toBeDisabled();
  await page.keyboard.press("Escape");
});

test("mission : plan validé, fichier produit et rapport", async () => {
  await go("Missions");
  await page.getByRole("button", { name: "Nouvelle mission" }).click();
  await page.getByLabel("Objectif").fill("Préparer une synthèse des ventes du trimestre");
  await shot(page, "07-nouvelle-mission");
  await page.getByRole("button", { name: "Lancer la mission" }).click();
  await expect(page.getByRole("heading", { name: "Valider le plan ?" })).toBeVisible();
  await shot(page, "08-plan");
  await page.getByRole("button", { name: "Valider le plan" }).click();
  await expect(page.getByText("Les deux tâches sont terminées.")).toBeVisible({ timeout: 40_000 });
  await expect(page.getByRole("button", { name: "Télécharger synthese.md" })).toBeVisible();
  await shot(page, "09-mission");
});

test("grosse demande : mission proposée, lancée seulement après accord", async () => {
  await go("Nouvelle conversation");
  await ask("Fais-moi un business plan complet pour un café-lecture");
  await expect(page.getByText("Je la lance ?")).toBeVisible();
  await expect(page.getByText("Chiffrer le lancement")).toBeVisible();
  await shot(page, "09-proposition");
  await page.getByRole("button", { name: "Répondre directement" }).click();
  await expect(page.getByText("Elle fonctionne aussi avec les nombres négatifs.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Lancer la mission" })).toHaveCount(0);

  await go("Nouvelle conversation");
  await ask("Fais-moi un business plan complet pour un café-lecture");
  await page.getByRole("button", { name: "Lancer la mission" }).click();
  await expect(page.getByText("Les deux tâches sont terminées.")).toBeVisible({ timeout: 40_000 });
  await shot(page, "09-proposition-lancee");
});

test("mémoire et documents", async () => {
  await go("Mémoire");
  await page.getByRole("button", { name: "Ajouter" }).click();
  await page.getByLabel("À retenir").fill("Je préfère les réponses courtes");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Je préfère les réponses courtes")).toBeVisible();
  await shot(page, "10-memoire");
  await go("Bibliothèque documentaire");
  await expect(page.getByRole("heading", { name: "Bibliothèque documentaire" })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({ name: "notes.md", mimeType: "text/markdown", buffer: Buffer.from("# Budget\n\nLe loyer est de 700 euros.") });
  await expect(page.getByText("notes.md").first()).toBeVisible();
  await page.getByLabel("Chercher dans le contenu").fill("loyer");
  await expect(page.getByText(/700 euros/)).toBeVisible();
  await shot(page, "11-documents");
});

test("budget, outils, agents et paramètres", async () => {
  await go("Statistiques et coûts");
  await page.getByLabel("Par mois, en dollars").fill("10");
  await page.getByRole("button", { name: "Enregistrer" }).click();
  await expect(page.getByText("Budget enregistré.")).toBeVisible();
  await shot(page, "12-couts");
  await go("Outils et intégrations");
  await expect(page.getByText("Outils intégrés")).toBeVisible();
  await shot(page, "13-outils");
  await go("Agents");
  await expect(page.getByRole("heading", { name: "Vérificateur" })).toBeVisible();
  await shot(page, "14-agents");
  await go("Historique");
  await shot(page, "15-historique");
  await page.getByRole("tab", { name: "Archives" }).click();
  await expect(page.getByText("Aucune archive")).toBeVisible();
  await shot(page, "15-archives-vides");
  await go("Paramètres");
  await page.getByLabel("Thème").selectOption("light");
  await shot(page, "16-parametres-clair");
});

test("compte Google : projet enregistré, puis accord demandé en lecture seule", async () => {
  await go("Paramètres");
  await expect(page.getByText("Aucun compte relié.")).toBeVisible();
  await page.getByRole("button", { name: "Commencer" }).click();
  await expect(page.getByLabel("Adresse de retour à donner à Google")).toHaveValue(`${API}/api/v1/google/callback`);
  await page.getByLabel("ID client").fill("123456-abc.apps.googleusercontent.com");
  await page.getByLabel("Code secret du client").fill("secret-de-test");
  await shot(page, "17-google-projet");
  await page.getByRole("button", { name: "Enregistrer", exact: true }).last().click();
  await page.getByRole("button", { name: "Relier mon compte" }).click();
  const url = new URL((await page.getByRole("link", { name: "Continuer chez Google" }).getAttribute("href"))!);
  expect(url.origin).toBe("https://accounts.google.com");
  expect(url.searchParams.get("scope")!.split(" ").every((x) => x.endsWith("readonly"))).toBe(true);
  await page.getByText("Mails et agenda Google").scrollIntoViewIfNeeded();
  await shot(page, "18-google-relier");
  await page.getByRole("button", { name: "Retirer mon compte Google" }).click();
  await page.getByRole("button", { name: "Retirer", exact: true }).click();
  await expect(page.getByText("Aucun compte relié.")).toBeVisible();
});

test("accueil : Aira en pleine page sur téléphone, petite fenêtre et ordinateur", async () => {
  for (const [name, width, height] of [["telephone", 412, 915], ["clavier", 412, 520], ["tablette", 820, 1180], ["ordinateur", 1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/");
    // Clavier ouvert, la place manque : Aira et la saisie seulement.
    await expect(page.getByRole("heading", { name: /On commence par quoi/ })).toBeVisible({ visible: height > 576 });
    await expect(page.getByLabel("Ta demande")).toBeInViewport({ ratio: 1 });
    if (shots) await page.waitForTimeout(900);
    await shot(page, `30-accueil-${name}`);
  }
});

test("mobile : navigation, thème clair et aucun débordement horizontal", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of ["", "historique", "agents", "missions", "memoire", "documents", "modeles", "outils", "couts", "parametres"]) {
    await page.goto(`/#/${path}`);
    await page.waitForTimeout(400);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(390);
    await shot(page, `20-mobile-${path || "chat"}`);
    if (path === "historique") {
      await page.getByRole("tab", { name: "Archives" }).click();
      await expect(page.getByText("Aucune archive")).toBeVisible();
      await shot(page, "20-mobile-archives");
    }
  }
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Menu" })).toBeVisible();
  await shot(page, "21-mobile-menu");
  await page.getByRole("dialog").getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("heading", { name: "Se connecter" })).toBeVisible();
  await shot(page, "22-mobile-connexion");
});

test("aucune erreur JavaScript ni violation de politique de sécurité", () => expect(errors).toEqual([]));
