# Reflux

Stratégie tour par tour sur tuiles hexagonales, sur une planète à marées : on extrait du minerai, on le rapatrie avant le décollage au tour 20, et la mer redessine le plateau à chaque tour.
Jeu original inspiré des mécaniques de Full Metal Planet (collecte, terrain qui change) et d'Advance Wars (règles lisibles, combat sans hasard). La conception est tenue dans le document « Cadrage — jeu de stratégie hexagonal » du projet claude.ai.

Même stack que KaijuX : TypeScript pur sans dépendance d'exécution, rendu WebGL 2, coque Android WebView, APK compilé par GitHub Actions.

## Structure

| Dossier | Contenu |
|---|---|
| `web/src/engine/` | Moteur pur et déterministe : géométrie hexagonale (`hex.ts`), règles et chiffres (`rules.ts`), état et ordres d'une partie (`game.ts`), aléatoire (`rng.ts`) |
| `web/src/world/` | Génération de carte symétrique à partir d'une graine ; carte du tutoriel (`tutorial.ts`) |
| `web/src/ui/intro.ts`, `web/src/ui/tutorial.ts` | Écrans d'explication et étapes du tutoriel guidé |
| `web/src/gl/` | Rendu 3D sans bibliothèque : maillages (`builder.ts`), modèles (`models.ts`), programmes GPU (`shaders.ts`), dessin d'une image (`scene3d.ts`) |
| `web/src/ui/stage.ts` | Mise en scène : joue les événements du moteur (forage, tir, embarquement, marée…) et pilote la caméra d'action |
| `web/src/ui/fx.ts`, `hud.ts`, `vignette.ts` | Particules, calque 2D (pastilles, dégâts), vignettes 3D des explications |
| `web/src/ui/render.ts` | Rendu 2D de secours, si WebGL 2 manque |
| `web/src/main.ts` | Caméra (glisser, pincer, molette), entrées, interface, sauvegarde |
| `app/src/main/assets/www/` | La web-app servie au navigateur et embarquée dans l'APK (`js/` est produit par la compilation) |
| `app/` | Coque Android (WebView, plein écran paysage) |

## Jouer sur PC ou tablette

```
npm install && npm run build
cd app/src/main/assets/www && python3 -m http.server 8000
```
Puis ouvrir http://localhost:8000. Paramètre `?seed=texte` : force une carte donnée (sans sauvegarde).
Paramètres d'affichage : `?2d` force le rendu 2D, `?hd` empêche la baisse automatique de finesse sur un appareil lent.
Sur iPad : ouvrir la page dans Safari puis « Sur l'écran d'accueil ».

## Récupérer l'APK

1. Chaque envoi sur `main` lance la compilation : onglet **Actions** › « Build APK » (environ 4 min).
2. L'APK est publié sur la branche **`builds`** (`Reflux.apk`) et en artefact `reflux-apk`.
3. Sur le téléphone : télécharger `Reflux.apk`, l'ouvrir, autoriser « Installer des applis inconnues ».

## Vue 3D et caméra d'action

On joue vu de haut. Quand une unité fore, dépose, tire, embarque, débarque ou sort de la base, la caméra plonge sur la scène puis revient. Toucher l'écran accélère l'action ; le menu permet de couper la caméra (« Caméra d'action »), les animations se jouent alors en vue de haut.

## Règles (jalon 2)

- Au premier lancement : 6 écrans d'explication, puis un tutoriel guidé sur une petite carte (`?tuto` dans l'URL pour le relancer). Ensuite, menu : partie à deux, tutoriel, règles.
- Deux joueurs sur le même appareil, 20 tours. Chaque unité se déplace une fois puis agit une fois.
- Marée sur 4 tours : basse, montante, haute, descendante. Les récifs sont à sec à marée basse seulement, les marais sont noyés à marée haute. Les cases en pointillé changent au tour suivant.
- Une unité terrestre recouverte est noyée, un navire à sec est échoué : immobilisés et sans riposte jusqu'au changement de marée.
- La foreuse extrait le minerai (1 par action, 2 au plus) et le dépose à sa base ou le charge dans une barge adjacente.
- La barge transporte 4 minerais ou 2 unités terrestres : on embarque en déplaçant l'unité sur la barge, on débarque sur une terre adjacente.
- Combat sans hasard : dégâts = table attaquant × cible × PV de l'attaquant ÷ 10 × (1 − abri du terrain), riposte au contact, aperçu avant de confirmer. Le mortier tire à 2–3 cases (+1 sur une crête) sans bouger, et ne riposte pas.
- La base rapporte 1 minerai par tour et produit une unité par tour (les navires sont mis à l'eau à 3 cases au plus).
- Victoire immédiate en terminant son tour avec une unité de combat terrestre sur la base adverse ; sinon, au tour 20, score = minerai en stock + 1 par unité à 2 cases ou moins de sa base.

## Visuels (ChatGPT)

Ces images ont servi de modèle aux volumes 3D et restent utilisées par le rendu 2D de secours. Les images de `app/src/main/assets/www/img/` sont générées avec ChatGPT, style anime simple et coloré, vue de dessus :
- `tiles/<terrain>_1..3.png` : 3 variantes par terrain (plaine, marais, récif, crête, mer, haut-fond = terrain noyé par la marée), découpées en hexagone aux coins arrondis par le rendu ;
- `units/<unité>_0.png` (vermillon) et `_1.png` (ocre, dérivée par rotation de teinte), `base_0/1.png`, `gisement.png`.

Prompts : `tools/art/assets.json`. Les images faites dans ChatGPT et téléchargées sous les noms `reflux_<terrain>_a|b|c.png`, `reflux_unit_<unité>.png`, `reflux_base.png`, `reflux_gisement.png` s'intègrent avec `python3 tools/art/ingest.py <dossier>` (recadrage, détourage du fond vert, version ocre). `tools/art/generate.py` fait la même chose par l'API OpenAI si une clé `OPENAI_API_KEY` est disponible. Sans image, le jeu dessine une version de repli.
