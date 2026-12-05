.PHONY: build test integration web-build configure up down logs source-zip
PYTHON ?= python3
export DATABASE_URL := sqlite://$(CURDIR)/infra/relay-engine/db_v2.sqlite3

build:
	cargo build --locked --release -p birdesk-server

test:
	cargo test --locked -p smartassist-core -p smartassist-store -p birdesk-control
	cargo test --locked --no-default-features -p birdesk-relay-engine --lib
	node --test smartassist/workspace/tests/*.test.cjs
	npm --prefix smartassist/portal test
	$(PYTHON) -m unittest discover -s clients/policy -p 'test_*.py'

integration:
	cargo build --locked -p birdesk-server
	$(PYTHON) tests/integration/monolith_http.py

web-build:
	npm --prefix smartassist/portal ci --ignore-scripts
	npm --prefix smartassist/portal run build

up:
	docker compose --env-file infra/deploy/.env -f infra/deploy/compose.yaml up -d --build

down:
	docker compose --env-file infra/deploy/.env -f infra/deploy/compose.yaml down

logs:
	docker compose --env-file infra/deploy/.env -f infra/deploy/compose.yaml logs --tail 100 -f

source-zip:
	$(PYTHON) scripts/package_source.py
