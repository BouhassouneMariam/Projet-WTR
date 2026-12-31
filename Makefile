.PHONY: build test db-up db-down

build:
	npm --prefix backend run build
	npm --prefix web run build

test:
	npm --prefix backend test
	npm --prefix web run typecheck

db-up:
	docker compose up -d db

db-down:
	docker compose down
