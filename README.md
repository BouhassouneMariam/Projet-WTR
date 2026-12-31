# WTR — Boutique en ligne

Application e-commerce en TypeScript : interface React, API Node.js, PostgreSQL
et interfaces de gestion en terminal/SSH. L'API gère l'authentification par
jeton, le catalogue, les paniers, les commandes, le paiement simulé et les
annonces diffusées en temps réel par Server-Sent Events. Le flux authentifié
diffuse aussi les alertes personnelles uniquement aux onglets du compte visé,
et l’interface les affiche quelle que soit la page ouverte.

## Démarrer avec Docker Compose

Prérequis : Docker Compose. Copiez `.env.example` vers `.env`, puis lancez :

```sh
docker compose up --build -d --wait
```

- Front : [http://localhost:3000](http://localhost:3000)
- API : [http://localhost:8080](http://localhost:8080)
- État de santé : [http://localhost:8080/health](http://localhost:8080/health)
- Mailpit : [http://localhost:8025](http://localhost:8025)

Créez le premier administrateur avec :

```sh
docker compose --profile setup run --rm init-admin
```

Les codes de confirmation et de récupération de mot de passe sont
reçus dans Mailpit. Les ports et paramètres de base de données sont configurables
dans `.env`.

Les migrations `migrations/` sont exécutées à la création du volume PostgreSQL.
Pour appliquer de nouvelles migrations sur une base existante, suivez les
instructions du fichier de migration correspondant ; ne supprimez pas le volume
si vous souhaitez conserver les données.

## Développement local

Prérequis : Node.js 22 ou supérieur, npm et PostgreSQL. Démarrez PostgreSQL et
Mailpit avec `docker compose up -d db mailpit`, puis installez les dépendances :

```sh
npm --prefix backend install
npm --prefix web install
```

Dans deux terminaux séparés, démarrez le backend et le front :

```sh
npm --prefix backend run dev
```

```sh
npm --prefix web run dev
```

Vite relaie `/api` et `/health` vers `http://127.0.0.1:8080`. Pour le backend
lancé directement sur l'hôte, configurez `SMTP_HOST=localhost` dans `.env`
(Compose utilise le service `mailpit`). Pour compiler ou vérifier les types :

```sh
npm --prefix backend run build
npm --prefix backend run typecheck
npm --prefix web run build
```

## Interfaces terminal et SSH

Les interfaces client et administrateur sont également en TypeScript. Après
avoir compilé le backend, lancez `npm --prefix backend run client` ou
`npm --prefix backend run admin`. Les variables `API_URL` et `API_TOKEN`
permettent de choisir l'API et une session existante.

Les serveurs SSH n'ouvrent jamais de shell système : ils exposent uniquement
l'interface applicative. Configurez les clés dans `.env`, puis lancez
`npm --prefix backend run ssh:client` ou `npm --prefix backend run ssh:admin`.
Le client SSH s'authentifie avec l'e-mail et le mot de passe d'un compte
confirmé ; l'accès administrateur utilise `SSH_ADMIN_PUBLIC_KEY`.

Pour créer un administrateur avec une invite interactive hors Docker, exécutez
`npm --prefix backend run init-admin`.

## API principale

Les routes privées attendent `Authorization: Bearer <jeton>`.

- `POST /api/auth/register`, `/login`, `/confirm`, `/resend-confirmation`,
  `/forgot-password`, `/reset-password` et `/logout`
- `GET /api/users/me`
- `GET /api/products`, `/api/products/:id` et `/api/categories`
- `GET /api/cart`, `POST /api/cart/items`, `PATCH /api/cart/items/:id` et
  `DELETE /api/cart/items/:id`
- `GET /api/payments/preview` et `POST /api/payments`
- `GET /api/orders` et `GET /api/orders/:code`
- `GET /api/announcements` et le flux SSE `GET /api/events`
- Routes d'administration sous `/api/admin`

`GET /api/admin/dashboard` est réservé aux administrateurs et retourne un état
initial : comptes uniques ayant un flux SSE ouvert et compteurs par vente
(présents, messages, réservations). Le tableau charge cet état une fois à son
ouverture, puis reçoit les mises à jour `admin.stats` sur `GET /api/events`,
sans interrogation périodique. Les modules backend publient les événements
`reservation.created`, `room.presence`, `chat.sent` et `room.excluded` avec
`publish(type, payload)` depuis `backend/src/event-stream.ts`. Les alertes de
réservation et d’exclusion restent privées pour le compte concerné. Les
compteurs de vente sont en mémoire et repartent à zéro au redémarrage du
serveur ; le compteur de comptes connectés reflète les connexions SSE actives.

Les migrations sont partagées par l'API TypeScript et la configuration Docker.
Les mots de passe utilisent PBKDF2-SHA256 et les jetons ne sont enregistrés
qu'avec leur empreinte. Le paiement est simulé ; aucune donnée de carte n'est
conservée.
