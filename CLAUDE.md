# Reflux — consignes pour Claude

- Langue : français (code commenté en français, messages de commit en français). Tutoiement avec l'utilisateur.
- La conception fait foi dans le document « Cadrage — jeu de stratégie hexagonal » du projet claude.ai « Full Metal Planet ». Jeu original : ne reprendre ni noms, ni unités, ni graphismes de Full Metal Planet ou d'Advance Wars.
- Architecture : le moteur (`web/src/engine`, `web/src/world`) est du TypeScript pur, **déterministe** (graine via `Rng`), sans accès au DOM ni à `Math.random`. Seuls `main.ts` et `web/src/ui` touchent au canvas et au DOM.
- Tous les chiffres d'équilibrage vivent dans `web/src/engine/rules.ts`.
- Pas de dépendance d'exécution : la web-app doit tourner hors ligne dans la WebView Android. TypeScript est la seule dépendance de développement.
- Géométrie : coordonnées axiales (q, r), hexagones pointe en haut, unité de longueur = rayon d'un hexagone. Carte symétrique par demi-tour autour de (0, 0).
- Direction artistique : trait noir épais façon encrage, papier clair, aplats codés (bleu pour l'eau, vermillon et ocre pour les camps). L'interface reste en noir et blanc.
- Vérifier visuellement (capture navigateur) avant de livrer un changement d'affichage.
