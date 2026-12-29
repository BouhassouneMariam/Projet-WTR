# Ventes flash

## Tests

Avec Node.js 24, depuis la racine du projet

```sh
node --test api/modules/sales/tests/reservations.test.ts
```

Pour vérifier les types et tester les réservations simultanées sur PostgreSQL

```sh
docker compose -f api/modules/sales/tests/compose.test.yml up --abort-on-container-exit --exit-code-from tests
docker compose -f api/modules/sales/tests/compose.test.yml down
```

La base de test est temporaire. Sans Docker, le test PostgreSQL nécessite
`pg` et une variable `WTR_TEST_DATABASE_URL` pointant vers une base de test.

## Données de test

Sur une base WTR neuve, exécuter `db/010_sales.sql` puis `db/011_sales_fixtures.sql`.
La boutique Go utilise déjà des tables du même nom. Garder les deux bases séparées.

| Identifiant | Donnée |
| --- | --- |
| U1 | Léa, lea@example.test, USER |
| U2 | Sam, sam@example.test, USER |
| A1 | Admin, admin@example.test, ADMIN |
| S1 | Casque à 89 €, une unité |
| S2 | Clavier à 59 €, trois unités |

Le chargement des données conserve les réservations et le stock existant.
Les modules échangent les identifiants publics `business_id`.

## Réservation WebSocket

Brancher `registerReservations(socket, options)` lors de la connexion Socket.IO en mode WebSocket.
Le client envoie `sale:reserve` avec `saleId`, `requestId` et une fonction de réponse.

- `sales` utilise `createSales(postgresSales(pool), canAct)`. Le module des salons vérifie la présence et les exclusions.
- `getSession()` relit la session côté serveur à chaque demande.
- `sendStock(saleId, stock)` diffuse `sale:stock` dans le salon concerné, émetteur compris, avec uniquement `saleId` et `stock`.
- `publish` transmet `reservation.created` au bus interne pour les notifications et les statistiques.

Le demandeur reçoit `ok`, `requestId` et le stock ou un code et un motif en français.
Les refus ne déclenchent aucune diffusion. Pour tester avec les salons et le bus simulés, lancer
`node --test api/modules/sales/tests/websocket.test.ts`.
