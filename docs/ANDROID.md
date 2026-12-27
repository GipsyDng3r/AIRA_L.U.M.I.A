# Application Android

La même interface que le site, dans une application Capacitor 9. Android 8 ou plus récent. Le serveur doit être en HTTPS et `https://localhost` doit figurer dans `CORS_ORIGINS`.

## Installer

**APK de test** : dans l'onglet *Actions* du dépôt, ouvre la dernière exécution réussie de « Tests » et télécharge `nexus-ai-debug-apk`. Il s'installe à côté de la version définitive, sous un autre identifiant. Sa clé change à chaque compilation : désinstalle l'ancien avant d'en installer un nouveau.

**Version publiée** : page *Releases* du dépôt.

Android demande d'autoriser l'installation depuis ton navigateur, puisque l'application ne vient pas du Play Store.

## Signer tes versions

Crée ta clé une seule fois et garde-la : sans elle, plus aucune mise à jour n'est possible.

```bash
keytool -genkeypair -v -keystore nexus-release.jks -alias nexus -keyalg RSA -keysize 4096 -validity 10000
base64 -w0 nexus-release.jks
```

Dans *Settings*, *Secrets and variables*, *Actions*, crée :

| Secret | Contenu |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | la sortie de la commande `base64` |
| `ANDROID_KEYSTORE_PASSWORD` | le mot de passe du fichier |
| `ANDROID_KEY_ALIAS` | `nexus` |
| `ANDROID_KEY_PASSWORD` | le mot de passe de la clé |

Sans ces secrets, la version publiée contient un APK de test, nommé `DEBUG` et marqué comme préversion.

## Publier une version

```bash
git tag v0.1.0
git push origin v0.1.0
```

Le nom de version vient du tag. Le code interne vaut `majeur × 1 000 000 + mineur × 1 000 + correctif`.

## Compiler soi-même

Il faut Node 24, Java 21 et le SDK Android 37 (`ANDROID_HOME`).

```bash
cd apps/web && npm ci && npm run android:sync
cd ../android && ./gradlew assembleDebug
# app/build/outputs/apk/debug/app-debug.apk
```

Pour une version signée : définis `ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` et `ANDROID_KEY_PASSWORD`, puis `./gradlew assembleRelease`.

## Autorisations

| Autorisation | Demandée quand |
|---|---|
| Appareil photo | tu touches « Prendre une photo » |
| Microphone | tu touches « Dicter » |
| Notifications | tu les actives dans les paramètres |

La dictée utilise le service vocal du téléphone, souvent celui de Google. Elle est donc désactivée en mode 100 % local.

## Limites

- Les notifications n'arrivent que si l'application est ouverte ou récemment en arrière-plan. Les missions, elles, continuent sur le serveur.
- La session est exclue des sauvegardes Google : il faut se reconnecter sur un nouveau téléphone.
