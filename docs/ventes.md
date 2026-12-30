# Ventes flash

## Démonstration du module

Le parcours WTR utilise TypeScript dans le navigateur et sur le serveur Node.js 24.
PostgreSQL stocke les comptes, les ventes, les réservations et les messages.
Le serveur Go historique et ses migrations ne sont pas utilisés par cette démo.
Le salon de test sert à vérifier les ventes avant l’intégration des salons et du flux SSE.

Depuis la racine, avec Docker Compose, lancer

```sh
docker compose -f tests/wtr/compose.yaml up --build -d
docker compose -f tests/wtr/compose.yaml exec demo npm --prefix api/modules/bonus test
```

Ouvrir [la connexion](http://127.0.0.1:3104/login) dans deux navigateurs.
Les tests utilisent des schémas distincts de la démo. Le conteneur PostgreSQL
charge automatiquement les scripts de `db/010_sales.sql` à `db/014_room_history.sql`.
La base temporaire est effacée à l’arrêt du conteneur. Pour recommencer avec le stock initial,
exécuter `docker compose -f tests/wtr/compose.yaml down` puis relancer la première commande.

| Compte | Identifiant | Rôle | Adresse de test | Mot de passe de test |
| --- | --- | --- | --- | --- |
| Léa | U1 | USER | lea@example.test | Lea-WTR-2026 |
| Sam | U2 | USER | sam@example.test | Sam-WTR-2026 |
| Admin | A1 | ADMIN | admin@example.test | Admin-WTR-2026 |

Sans Docker, suivre [la démo SQLite et les tests des bonus](bonus.md).
Les réglages du module Docker sont définis dans `tests/wtr/compose.yaml`.
`DATABASE_URL` désigne la base de démo, `WTR_TEST_DATABASE_URL` celle des tests
et `WTR_HOST` l’adresse d’écoute dans le conteneur. Le port 3104 est publié uniquement en local.
Utiliser une base de test dédiée. Les tests PostgreSQL créent et suppriment leurs propres schémas.

## Montrer le dernier article

1. Connecter Léa et Sam. Ouvrir la fiche du casque S1 à 89 € dans les deux navigateurs. Vérifier qu’il reste une unité.
2. Ouvrir les outils de développement, puis Réseau et la connexion WebSocket. Cliquer sur « Réserver » dans les deux fenêtres presque en même temps.
3. Vérifier la confirmation du gagnant et le stock nul dans les deux fenêtres. Si la seconde demande arrive après la mise à jour visuelle, le bouton a déjà disparu. Le test automatisé envoie les deux demandes sans attendre la première réponse et vérifie le refus `STOCK_EMPTY`.
4. Recharger les fiches. Seul le gagnant voit « Article réservé ». Ouvrir le clavier S2 à 59 € et vérifier que les trois unités sont disponibles.
5. Afficher l’état de la base avec la commande suivante dans PowerShell.

```powershell
Get-Content -Raw api/modules/sales/tests/stock.sql | docker compose -f tests/wtr/compose.yaml exec -T db psql -U postgres -d wtr_test -v ON_ERROR_STOP=1
```

Résultat attendu après cette course, avant toute réservation du clavier

| vente | stock | reservations | clients |
| --- | --- | --- | --- |
| S1 | 0 | 1 | U1 ou U2 |
| S2 | 3 | 0 | vide |

La requête [stock.sql](../api/modules/sales/tests/stock.sql) joint chaque vente à ses réservations.
Elle est également exécutée par [le test WebSocket](../api/modules/bonus/tests/integration.test.ts).
Pour retrouver les UUID générés lors du chargement, exécuter dans la base de démo

```sql
SELECT business_id, id, name FROM users ORDER BY business_id;
SELECT business_id, id, name FROM products ORDER BY business_id;
SELECT business_id, id, product_id FROM sales ORDER BY business_id;
```

Les modules échangent les identifiants publics stables `business_id`. Les UUID peuvent changer à chaque création de la base.

## Explication pour la soutenance

**Pourquoi WebSocket ?** Le navigateur envoie une demande et le serveur répond au client
tout en mettant à jour les autres membres. Une seule connexion transporte les échanges dans les deux sens.
La fiche récupère l’état initial en HTTP. Ensuite, le serveur pousse les changements de stock.

**Pourquoi une seule réservation ?** Dans [postgres.ts](../api/modules/sales/postgres.ts),
la transaction verrouille la ligne de la vente avec `SELECT ... FOR UPDATE`.
La deuxième demande attend la première puis relit le stock. La base interdit un stock négatif
et deux réservations du même compte pour la même vente. Si l’insertion échoue, `ROLLBACK`
annule la baisse du stock. Le bouton désactivé évite un double clic, la transaction protège aussi
contre deux onglets ou deux clients différents.

**Comment vérifier les refus ?** Sur S2, réserver depuis deux onglets du même compte.
Une seule demande peut aboutir. Le test [postgres.test.ts](../api/modules/sales/tests/postgres.test.ts)
vérifie aussi une vente fermée, les contraintes SQL et l’annulation après un échec d’insertion.

**Comment montrer les deux bonus ?** Envoyer une image et montrer sa trame binaire dans Réseau.
Couper la connexion du second navigateur pendant l’envoi de deux textes et d’une image.
Au retour, vérifier l’ordre des trois messages et l’absence de doublon. Le client transmet
le dernier identifiant reçu par salon et le serveur revérifie les droits avant la reprise.

## Branchement dans l’application commune

| Échange | Destinataire | Contenu |
| --- | --- | --- |
| `sale:reserve` | Serveur | `saleId`, `requestId` |
| Réponse privée | Demandeur | `requestId`, `ok`, puis `stock` ou `code` et `message` |
| `sale:stock` | Membres du salon concerné | `saleId`, `stock` |
| `reservation.created` | Bus interne pour les notifications et le tableau de bord | `eventId`, `saleId`, `userId`, `stock` |

La démo utilise `sale:result` pour la réponse privée. Avec Socket.IO, brancher
`registerReservations(socket, options)` et utiliser la fonction de réponse du demandeur.
Le module des salons fournit `canAct(socketId, saleId)` pour contrôler la présence et les exclusions.
À l’entrée et à la reconnexion, transmettre l’état actuel de la vente au bouton.
Tester qu’une exclusion interdit aussi la réservation, les images et la reprise de l’historique.

Pour le SSE, utiliser la session de [l’API de connexion](authentification.md).
Le module ventes lit `sessionStorage.getItem('access_token')`. Le profil renvoie `USER` ou `ADMIN`.
Partager la même clé et les mêmes rôles entre les écrans. La notification personnelle
cible le compte de l’événement interne, même quand il consulte une autre page.
Un refus ne déclenche ni nouveau stock ni notification.
