# Images et reprise de la discussion

## Démo locale

Utiliser Node.js 24 et lancer ces commandes depuis la racine du dépôt.

```sh
npm --prefix api/modules/bonus install
npm --prefix api/modules/bonus test
npm --prefix api/modules/bonus run demo
```

Ouvrir http://127.0.0.1:3104/login dans deux navigateurs.
La base SQLite est temporaire. Elle disparaît à l’arrêt du serveur.
Le salon de cette démo sert uniquement à tester les deux bonus. Les réservations
et la modération seront raccordées dans l’application commune.

| Navigateur | Compte local | Mot de passe local |
| --- | --- | --- |
| A | lea@example.test | Lea-WTR-2026 |
| B | sam@example.test | Sam-WTR-2026 |

1. Ouvrir la vente du casque dans les deux navigateurs. Vérifier la mention « Connecté ».
2. Envoyer une image depuis A. Vérifier son affichage dans les deux fenêtres. Dans Réseau, ouvrir les messages de la connexion WebSocket pour voir la trame binaire. Aucun fichier ne passe par une requête HTTP séparée.
3. Couper la connexion du navigateur B. Attendre la mention « Reconnexion… ». Garder A connecté et envoyer deux textes séparés par une image.
4. Rétablir la connexion de B sans recharger la page. Vérifier les trois messages dans l’ordre et en un seul exemplaire.
5. Ouvrir la vente du clavier dans un autre onglet et vérifier que les messages du casque n’y apparaissent pas.

## Raccordement aux salons

La démo utilise WebSocket natif sur le port local 3104. Dans l’application commune,
réutiliser la connexion du salon. Le serveur de démo ne doit pas tourner en production.

- **Images.** Brancher le bouton créé par `imagePicker` sur un envoi binaire du salon.
  Appeler `sendImage(saleId, bytes, options)` côté serveur. Les fonctions `canAct` et
  `publish` doivent contrôler la session et la présence puis enregistrer et diffuser
  uniquement dans le salon. Les fichiers JPEG, PNG et WebP sont limités à 768 Ko.
  Le serveur décode les images et les convertit en WebP avec une dimension maximale de 1 280 px.
- **Historique.** Appliquer `db/014_room_history.sql` après la création des comptes et
  des ventes. Appeler `createHistory(db).save` pour chaque message public avant sa
  diffusion. Le message porte un identifiant unique. Garder les messages privés hors de cet historique.
- **Reconnexion.** Créer une instance de `roomRecovery` par salon rejoint. À chaque
  reconnexion, envoyer le résultat de `resume()` pour chacun de ces salons.
  Vérifier la session et les exclusions avant de réinscrire la connexion, puis
  appeler `replay(saleId, after, canRead, send)`. Passer les messages reçus à
  `receive`, puis appeler `ready()` à la fin de la reprise. Retirer les salons
  quittés ou interdits de la liste à rejoindre.

Les modules de test sont dans `api/modules/bonus/tests`. Les contrôles unitaires
couvrent les formats, la taille, la perte d’accès, les messages simultanés pendant
la reprise et les coupures successives.
