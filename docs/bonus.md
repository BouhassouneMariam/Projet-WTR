# Démo des ventes en temps réel

La démo réunit la connexion, les fiches produits, la réservation, le stock en direct,
les images et la reprise de la discussion. Elle utilise un salon de test.
La modération des salons et les notifications SSE restent à brancher dans l’application commune.
Le serveur signale chaque réservation réussie par un événement interne `reservation.created`.

## Démarrer avec SQLite

Avec Node.js 24, lancer ces commandes depuis la racine du dépôt.

```sh
npm --prefix api ci
npm --prefix api run check
npm --prefix api test
npm --prefix api run demo
```

Les modules de connexion, de vente et de discussion utilisent les dépendances communes
du dossier `api`. Une seule installation suffit. Avec une base de test PostgreSQL
accessible, définir `WTR_TEST_DATABASE_URL` avant de lancer `npm --prefix api test`.

Sans variable `DATABASE_URL`, la base SQLite est en mémoire. Un redémarrage
réinitialise le stock et la discussion. Le test propre à PostgreSQL est ignoré
si `WTR_TEST_DATABASE_URL` est absente.

## Démarrer avec PostgreSQL

Arrêter la démo locale pour libérer le port 3104. Depuis la racine du dépôt, lancer

```sh
docker compose -f tests/wtr/compose.yaml up --build -d
docker compose -f tests/wtr/compose.yaml exec demo npm test
```

La base de la démo charge les scripts SQL du dossier `db`. Les tests de réservation
et les trois scénarios WebSocket utilisent des schémas temporaires séparés.
Pour arrêter les deux conteneurs et effacer la base temporaire, exécuter
`docker compose -f tests/wtr/compose.yaml down`.

## Vérifier le parcours

Ouvrir [la page de connexion](http://127.0.0.1:3104/login) dans deux fenêtres,
une normale et une privée.

| Fenêtre | Compte local | Mot de passe local |
| --- | --- | --- |
| A | lea@example.test | Lea-WTR-2026 |
| B | sam@example.test | Sam-WTR-2026 |
| Admin | admin@example.test | Admin-WTR-2026 |

1. Ouvrir la vente du casque dans les deux fenêtres. Vérifier la mention « Connecté ».
2. Envoyer une image depuis A et vérifier son affichage dans les deux fenêtres. Dans les outils de développement, ouvrir Réseau puis les messages WebSocket pour voir la trame binaire.
3. Couper la connexion de B. Attendre la mention « Reconnexion… » et envoyer depuis A deux textes séparés par une image.
4. Rétablir la connexion de B sans recharger la page. Vérifier les trois messages dans l’ordre et en un seul exemplaire.
5. Cliquer sur « Réserver » dans les deux fenêtres pour le dernier casque. Un seul compte reçoit la confirmation. Le stock passe à zéro dans les deux fenêtres. Recharger la page pour vérifier que seul le gagnant voit « Article réservé ».
6. Ouvrir la vente du clavier. Les trois exemplaires restent disponibles et les messages du casque ne sont pas visibles.
7. Se connecter avec le compte admin sur le clavier. Le bouton de réservation doit rester masqué.

## Raccordement aux salons

La démo utilise WebSocket natif sur le port local 3104. Dans l’application commune,
réutiliser la connexion du salon. Le serveur de démo ne doit pas tourner en production.

- **Images.** Brancher le bouton créé par `imagePicker` sur un envoi binaire du salon.
  Appeler `sendImage(saleId, bytes, options)` côté serveur. Les fonctions `canAct` et
  `publish` doivent contrôler la session et la présence puis enregistrer et diffuser
  uniquement dans le salon. Les fichiers JPEG, PNG et WebP sont limités à 768 Ko.
  Le serveur décode les images et les convertit en WebP avec une dimension maximale de 1 280 px.
- **Historique.** Appliquer `db/014_room_history.sql` après la création des comptes et
  des ventes. Créer une seule instance de `createHistory(db)` pour le serveur.
  Appeler `history.publish(saleId, getAuthor, contenu, broadcast)` pour les textes et les images.
  Chaque salon attend la fin de la diffusion avant d’enregistrer le message suivant.
  `getAuthor` vérifie la session et la présence au moment de l’envoi.
  Garder les messages privés hors de cet historique.
- **Reconnexion.** Créer une instance de `roomRecovery` par salon rejoint. À chaque
  reconnexion, envoyer le résultat de `resume()` pour chacun de ces salons.
  Vérifier la session et les exclusions avant de réinscrire la connexion, puis
  appeler `replay(saleId, after, canRead, send)`. Passer les messages reçus à
  `receive`, puis appeler `ready()` à la fin de la reprise. Retirer les salons
  quittés ou interdits de la liste à rejoindre.

Les modules de test sont dans `api/modules/bonus/tests`. Les contrôles unitaires
couvrent les formats, la taille, la perte d’accès, les messages simultanés pendant
la reprise et les coupures successives.
