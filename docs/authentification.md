# Connexion

## Démo locale

Depuis la racine du dépôt, avec Node.js 24

```sh
node api/modules/auth/tests/demo.ts
```

Ouvrir http://127.0.0.1:3103/login. La démonstration utilise SQLite en mémoire.
Les sessions disparaissent à l’arrêt du serveur.

| Compte | Adresse | Mot de passe local |
| --- | --- | --- |
| Léa (U1) | lea@example.test | Lea-WTR-2026 |
| Sam (U2) | sam@example.test | Sam-WTR-2026 |
| Admin (A1) | admin@example.test | Admin-WTR-2026 |

Pour tester les rôles, ouvrir deux onglets et connecter un compte différent dans chacun.
Après connexion, le catalogue s’ouvre sur `/ventes`. Cliquer sur une vente pour ouvrir
sa fiche ou sur le nom du compte pour se déconnecter. Le lien « Voir les ventes »
permet de revenir au catalogue depuis le compte.

## PostgreSQL

Sur la base WTR, appliquer dans cet ordre les scripts de démonstration.

1. `db/010_sales.sql`
2. `db/011_sales_fixtures.sql`
3. `db/012_auth.sql`
4. `db/013_auth_fixtures.sql`

Avec le paquet `pg` installé dans l’API et `DATABASE_URL` défini, lancer
`node api/modules/auth/start.ts`. Les identifiants ci-dessus sont réservés aux tests.

## API

- `POST /api/auth/login` reçoit un JSON avec `email` et `password`. La réponse contient `access_token` et `user`.
- `GET /api/users/me` renvoie `id`, `name` et `role` ou le statut 401 si la session est invalide.
- `POST /api/auth/logout` révoque le jeton de la requête et renvoie le statut 204.

Le navigateur conserve `access_token` dans le stockage de session de l’onglet.
Envoyer `Authorization: Bearer <access_token>` pour les requêtes authentifiées.
Chaque jeton est valable 24 heures.

Dans l’API commune, initialiser `const auth = createAuth(pool)`.
Brancher `authRoutes(auth)` sur les trois routes avant le middleware JSON.
Pour le flux SSE, appeler `await auth.getSession(req)` et refuser une session nulle.
Le rôle et l’identifiant proviennent de la base.

## Catalogue

Les routes `GET /api/sales` et `GET /api/sales/S1` utilisent le même jeton que
`GET /api/users/me`. Les prix sont exprimés en centimes. Le champ `reserved` concerne
uniquement le compte connecté. La fiche lit le stock au chargement puis écoute les mises à jour du salon.

Le composant de discussion pourra utiliser `#salon` et son attribut `data-sale-id`
dans la fiche de vente. La section reste masquée tant que le salon n’est pas branché.

## Bouton de réservation

La page émet `sale:ready` sur `document` avec `detail.saleId` dès que la fiche est prête.
Après une entrée ou une reconnexion réussie, le module des salons lui transmet sa connexion Socket.IO.

```ts
document.dispatchEvent(new CustomEvent('room:ready', {
  detail: { saleId, socket, state: { stock, open, reserved } }
}))
```

Le bouton reste désactivé sans salon. La démo autonome de connexion et de catalogue
ne lance pas le serveur de discussion. Pour tester la réservation, utiliser [la démo des ventes](ventes.md).
Dans le salon commun, raccorder le gestionnaire `registerReservations` au même socket côté serveur.
Le champ `reserved` ne concerne que le compte qui rejoint le salon.

Tester avec deux clients sur S1. Le premier réserve le casque et reçoit la confirmation.
Le second voit le stock épuisé. Recharger la page du premier compte pour vérifier que sa
réservation est conservée. Sur S2, vérifier qu’une exclusion désactive le bouton.

## Tests

```sh
node --test api/modules/auth/tests/*.test.ts
```
