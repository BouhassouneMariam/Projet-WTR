# Commandes et paiement

## Parcours client

La console client TypeScript s'utilise après compilation :

```powershell
npm --prefix backend run build
npm --prefix backend run client
```

Elle permet de parcourir/rechercher le catalogue, modifier le panier, consulter
les commandes et procéder au paiement simulé. La carte est contrôlée, mais son
numéro et son CVC ne sont jamais enregistrés. Le paiement crée une commande
`paid` et vide le panier dans une transaction avec les réservations de stock.

## Administration

```powershell
npm --prefix backend run admin
```

L'interface administrateur permet de gérer les comptes, les produits, les
annonces et les commandes. Les transitions de commande sont `pending` vers
`paid` ou `cancelled`, `paid` vers `shipping` ou `cancelled`, puis `shipping`
vers `delivered` ou `cancelled`. Une annulation exige un motif de 1 à 500
caractères.

## Accès SSH administrateur

Créez une paire de clés administrateur ; le serveur n'autorise que la clé
publique configurée :

```powershell
ssh-keygen -t ed25519 -f .ssh/admin
```

Avec l'API démarrée, configurez `SSH_HOST_KEY` et
`SSH_ADMIN_PUBLIC_KEY` dans `.env`, puis lancez :

```powershell
npm --prefix backend run ssh:admin
ssh -t -i .ssh/admin -p 2223 admin@localhost
```

`SSH_ADMIN_ADDR` définit l'adresse d'écoute (par défaut `127.0.0.1:2223`).
L'accès SSH ne donne jamais de shell système. Les routes API vérifient
également les droits administrateur.

## Routes commandes

| Méthode | Route | Opération |
| --- | --- | --- |
| GET | `/api/payments/preview` | Panier, total TTC et version |
| POST | `/api/payments` | Paiement simulé avec `version`, `card_number`, `expiry` (MM/AA) et `cvc` |
| GET | `/api/orders` | Commandes du compte connecté |
| GET | `/api/orders/{code}` | Détail, lignes et historique |
| GET | `/api/admin/orders` | Toutes les commandes (administrateur) |
| GET | `/api/admin/orders/{code}` | Détail pour l'administration |
| GET | `/api/admin/orders/options` | Clients et produits disponibles |
| POST | `/api/admin/orders` | Création d'une commande par l'administration |
| PATCH | `/api/admin/orders/{code}/status` | Changer le statut |

Les opérations de paiement et de commande sont atomiques : une incohérence de
stock ou de version annule la transaction. Les prix des lignes de commande sont
des instantanés, afin que les détails gardent les montants appliqués à l'achat.
Une réservation payée, par paiement client ou validation administrative, déclenche
une alerte privée dans tous les onglets ouverts de son compte. Les événements
d'exclusion des ventes utilisent le même flux ciblé via
`notifyAccountExcluded(userId, saleCode)` dans `backend/src/event-stream.ts`.
