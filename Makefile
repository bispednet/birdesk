.PHONY: build test verify integration web-build native-build source-zip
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
	$(PYTHON) -m unittest discover -s scripts/tests -p 'test_*.py'
	$(PYTHON) -m unittest discover -s tests -p 'test_*.py'

verify:
	$(PYTHON) scripts/verify.py --install --browser

integration:
	cargo build --locked -p birdesk-server
	$(PYTHON) tests/integration/monolith_http.py

web-build:
	npm --prefix smartassist/portal ci --ignore-scripts
	npm --prefix smartassist/portal run build

native-build:
	bash scripts/build-native-server.sh

source-zip:
	$(PYTHON) scripts/package_source.py
