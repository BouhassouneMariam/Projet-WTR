# Catalogue et panier

## Démarrage

L'application utilise Node.js/TypeScript pour le serveur et le terminal, React
avec TypeScript pour le front, et PostgreSQL pour les données. Voir le
[README](../README.md) pour Docker Compose et le développement local.

Sur une base existante, appliquez une seule fois les migrations qui ne s'y
trouvent pas encore. Une base neuve exécute automatiquement les migrations
numérotées lors de sa création.

Pour créer le premier administrateur :

```powershell
docker compose --profile setup run --rm init-admin
```

Pour utiliser les interfaces terminal après compilation :

```powershell
npm --prefix backend run build
npm --prefix backend run client
npm --prefix backend run admin
```

`API_URL` permet de choisir le serveur (par défaut `http://127.0.0.1:8080`).
`API_TOKEN` réutilise un jeton existant. Les catégories initiales sont créées
par les migrations.

## SSH client

Générez une clé d'hôte locale et vérifiez son empreinte :

```powershell
New-Item -ItemType Directory -Force .ssh
if (-not (Test-Path .ssh/host_ed25519)) {
    ssh-keygen -t ed25519 -f .ssh/host_ed25519
}
ssh-keygen -lf .ssh/host_ed25519.pub
```

Avec l'API démarrée, lancez le serveur SSH puis connectez-vous avec les
identifiants d'un compte confirmé :

```powershell
npm --prefix backend run ssh:client
ssh -t -p 2222 -l 'adresse-choisie@example.com' localhost
```

`SSH_HOST_KEY` choisit la clé privée du serveur et `SSH_ADDR` son adresse
d'écoute (par défaut `127.0.0.1:2222`). L'interface SSH n'ouvre pas de shell
système. La session API est révoquée à sa fermeture.

## Routes catalogue et panier

Les requêtes privées attendent `Authorization: Bearer <jeton>`.

| Méthode | Route | Opération |
| --- | --- | --- |
| GET | `/api/categories` | Catégories publiques |
| GET | `/api/products` | Catalogue et recherche publique |
| GET | `/api/products/{id}` | Fiche d'un produit actif |
| POST | `/api/admin/products` | Créer un produit (administrateur) |
| GET | `/api/cart` | Consulter le panier du compte connecté |
| POST | `/api/cart/items` | Ajouter `product_id` et `quantity` |
| PATCH | `/api/cart/items/{id}` | Remplacer la quantité |
| DELETE | `/api/cart/items/{id}` | Supprimer une ligne |

La recherche accepte les paramètres `name`, `description`, `category_id`,
`min_price_ht_cents`, `max_price_ht_cents`, `min_price_ttc_cents` et
`max_price_ttc_cents`. Les bornes sont inclusives ; les textes utilisent une
recherche partielle sans distinction de casse.

Exemple de création de produit :

```json
{
  "category_id": "550e8400-e29b-41d4-a716-446655440000",
  "name": "Clavier",
  "description": "Clavier mécanique",
  "price_ht_cents": 5000,
  "vat_rate_basis_points": 2000,
  "stock": 10
}
```

Les montants sont en centimes et la TVA en points de base (`2000` = 20 %).
Le serveur vérifie l'état actif et le stock avant de modifier un panier. Les
quantités doivent être positives et le prix TTC est calculé à partir du prix
unitaire HT avec arrondi au centime.
