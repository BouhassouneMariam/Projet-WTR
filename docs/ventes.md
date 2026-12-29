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

## Réservation

`createSales(postgresSales(pool), canAct)` fournit `getSale(saleId)` et
`reserve(session, socketId, saleId)`. Le serveur fournit la session et
l’identifiant du socket. Le module des salons vérifie la présence avec
`canAct(socketId, saleId)`.

Une réservation réussie renvoie le stock restant et l’identifiant de réservation.
Après validation en base, le serveur peut diffuser `sale:stock` au salon et
`reservation.created` au module de notifications. Seul le demandeur reçoit
le motif d’un refus.
