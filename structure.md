ecommerce/
│
├── web/
│   ├── src/
│   │   ├── modules/
│   │   │   ├── auth/
│   │   │   ├── catalog/
│   │   │   ├── cart/
│   │   │   ├── orders/
│   │   │   ├── payments/
│   │   │   └── admin/
│   │   ├── App.tsx
│   │   ├── main.tsx
│   │   └── styles.css
│   ├── Dockerfile
│   ├── package.json
│   ├── tsconfig.json
│   └── vite.config.ts
│
├── cmd/
│   ├── server/
│   │   └── main.go
│   ├── client/
│   │   └── main.go
│   ├── admin/
│   │   └── main.go
│   ├── ssh-client/
│   │   └── main.go
│   └── ssh-admin/
│       └── main.go
│
├── internal/
│   │
│   ├── domain/
│   │   ├── user/
│   │   │   ├── entity.go
│   │   │   ├── repository.go
│   │   │   └── errors.go
│   │   ├── product/
│   │   ├── cart/
│   │   ├── order/
│   │   └── payment/
│   │
│   ├── application/
│   │   ├── auth/
│   │   ├── user/
│   │   ├── product/
│   │   ├── cart/
│   │   ├── order/
│   │   └── payment/
│   │
│   ├── infrastructure/
│   │   ├── persistence/
│   │   │   └── postgres/
│   │   │       ├── user_repository.go
│   │   │       ├── product_repository.go
│   │   │       ├── cart_repository.go
│   │   │       └── order_repository.go
│   │   ├── security/
│   │   └── email/
│   │
│   ├── delivery/
│   │   ├── http/
│   │   │   ├── handlers/
│   │   │   ├── middleware/
│   │   │   ├── routes.go
│   │   │   └── dto/
│   │   ├── cli/
│   │   │   ├── client/
│   │   │   ├── admin/
│   │   │   └── styles/
│   │   └── ssh/
│   │
│   └── config/
│
├── migrations/
│   ├── 001_create_users.sql
│   ├── 002_create_products.sql
│   ├── 003_create_carts.sql
│   ├── 004_create_orders.sql
│   ├── 005_create_payments.sql
│   └── 006_seed_categories.sql
│
├── tests/
│   ├── integration/
│   └── e2e/
│
├── docker-compose.yml
├── Dockerfile
├── .env.example
├── go.mod
├── go.sum
├── Makefile
└── README.md

Docker Compose démarre PostgreSQL, applique les migrations et charge les
données initiales lors de la création du volume, puis démarre l'API Go et le
front TypeScript. Les modules du front sont des emplacements prêts à compléter.
