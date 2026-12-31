# Structure du projet

```text
.
├── backend/
│   ├── src/
│   │   ├── index.ts          # API HTTP, SSE, PostgreSQL et authentification
│   │   ├── cli.ts            # Interfaces terminal client et administration
│   │   ├── ssh.ts            # Points d'entrée des interfaces SSH
│   │   ├── security.ts       # Hachage PBKDF2-SHA256
│   │   └── security.test.ts  # Tests unitaires de sécurité
│   ├── package.json
│   └── tsconfig.json
├── web/
│   └── src/                  # Front React et TypeScript
├── migrations/               # Migrations PostgreSQL
├── tests/
│   └── demo/                 # Base de démonstration isolée
├── docker-compose.yml
└── Dockerfile                # Image du backend TypeScript
```

Le navigateur et les terminaux communiquent avec les mêmes routes API. Les
migrations SQL définissent le schéma consommé par le backend TypeScript.
