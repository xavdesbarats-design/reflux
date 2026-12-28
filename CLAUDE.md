# Reflux — consignes pour Claude

- Langue : français (code commenté en français, messages de commit en français). Tutoiement avec l'utilisateur.
- La conception fait foi dans le document « Cadrage — jeu de stratégie hexagonal » du projet claude.ai « Full Metal Planet ». Jeu original : ne reprendre ni noms, ni unités, ni graphismes de Full Metal Planet ou d'Advance Wars.
- Architecture : le moteur (`web/src/engine`, `web/src/world`) est du TypeScript pur, **déterministe** (graine via `Rng`), sans accès au DOM ni à `Math.random`. Seuls `main.ts`, `web/src/ui` et `web/src/gl` touchent au canvas et au DOM. Le moteur signale chaque ordre accompli par un `GameEvent` ; l'affichage le met en scène, sans jamais modifier l'état.
- Tous les chiffres d'équilibrage vivent dans `web/src/engine/rules.ts`.
- Pas de dépendance d'exécution : la web-app doit tourner hors ligne dans la WebView Android. TypeScript est la seule dépendance de développement.
- Géométrie : coordonnées axiales (q, r), hexagones pointe en haut, unité de longueur = rayon d'un hexagone. Carte symétrique par demi-tour autour de (0, 0).
- Rendu : WebGL 2 écrit à la main (`web/src/gl`), modèles construits par le code (`models.ts`), animations et caméra d'action dans `web/src/ui/stage.ts`. Le rendu 2D (`render.ts`) sert de secours sans WebGL 2 (`?2d`).
- Direction artistique : 3D « anime » simple et colorée, lumière en deux tons, contour noir façon encrage, vue de haut pour jouer. Camps vermillon et ocre, 3 variantes par terrain, tuiles aux coins arrondis. L'interface reste en noir et blanc.
- Vérifier visuellement (capture navigateur) avant de livrer un changement d'affichage.
