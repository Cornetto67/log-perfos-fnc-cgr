# Log + Perfos FNC-CGR — Application EFB iPad mini (PWA Hors-ligne)

Application web autonome inspirée fidèlement du classeur **Log+Perfos FNC-CGR v1.4.xlsm** :
- **Logs de navigation Étape 1 & Étape 2** + **Journal de Navigation** (imprimables **A4 Paysage**, liens inter-feuilles exacts).
- **Performances & Centrage AS-555 Fennec** (21 courbes constructeur, Enveloppe CG & Domaine H/V SVG) et **AS-532 Cougar** (+ Centrage cabine).
- **Cartons IFR 1/2, VFR 1/2, Perfo CIEH 1/2, Vol Form 1/2, FPL CERFA 14806*01, Log vierge**, et impression multi-feuilles.
- **Carte France, Corse & Pays Frontaliers** (miniature dans les Logs + plein écran tactile avec **IGN OACI-VFR 1:500 000**, Relief, Plan OSM et mode Hors-ligne).
- **Base aéronautique 2 couches** (**7 329+ points** France, Corse, BE/LU/DE/CH/IT/ES/AD/MC/GB, modèle magnétique **WMM2025**) :
  - **Couche 1 (AIRAC Civil)** : mise à jour automatique via GitHub Actions (Option B) ou import direct `XML_SIA` / `AIXM 4.5` (Option A).
  - **Couche 2 (Militaire / Local / Personnel)** : protégée et jamais écrasée lors des mises à jour AIRAC.

---

## Déploiement sur GitHub Pages & Installation sur iPad mini

1. Créez un dépôt GitHub (public ou privé avec Pages) et poussez les fichiers de ce dossier (hors le fichier `.xlsm` si vous ne souhaitez pas le publier).
2. Dans **Settings → Pages**, sélectionnez **Source : Deploy from a branch (`main` / `/root`)**.
3. Dans **Settings → Actions → General**, vérifiez que **Read and write permissions** est activé pour que le workflow `.github/workflows/update-airac.yml` puisse pousser les mises à jour AIRAC automatiquement chaque jeudi.
4. Sur votre **iPad mini**, ouvrez votre URL `https://<votre-compte>.github.io/<votre-depot>/` dans **Safari**, puis touchez **Partager → Sur l'écran d'accueil**.
5. L'application se met en cache automatiquement (Service Worker `sw.js`) et fonctionne **100 % hors-ligne en vol** (y compris les tuiles de carte OACI-VFR consultées avant le vol).

## Mise à jour AIRAC (Option A & Option B)

- **Option B (automatique / 1 clic)** : le workflow GitHub Actions exécute `scripts/update_airac.py` chaque jeudi (ou manuellement depuis l'onglet *Actions*). Dans l'application, touchez le badge **`AIRAC`** → **`🔄 Sync AIRAC (GitHub)`**.
- **Option A (import direct XML SIA / AIXM 4.5)** : téléchargez le lot XML gratuit sur le site du SIA (`sia.aviation-civile.gouv.fr`), puis dans l'onglet **`Points / AIRAC`** cliquez sur **`⬆ Importer XML SIA / AIXM`** — la base est mise à jour localement en 1 seconde sans écraser vos points militaires/locaux, avec rapport des modifications et détection des trajets impactés.
