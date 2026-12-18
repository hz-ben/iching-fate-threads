SHELL := /usr/bin/env bash
.DEFAULT_GOAL := help

.PHONY: \
	help install hooks-install dev build \
	typecheck test test-core test-web test-pg test-all \
	check-basic gitleaks pr-ci-local ci \
	db-push db-migrate

help: ## Show available targets
	@echo "iching-fate-threads — Developer & CI Commands"
	@echo ""
	@awk 'BEGIN {FS = ":.*## "} /^[a-zA-Z0-9_-]+:.*## / {printf "  %-16s %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Install workspace dependencies (frozen lockfile)
	bun install --frozen-lockfile

hooks-install: ## Point git core.hooksPath to .githooks
	git config core.hooksPath .githooks
	@echo "✓ Git hooks activated at .githooks (pre-commit, pre-push)"

dev: ## Start Next.js web development server
	bun run dev:web

build: ## Build production Next.js app
	bun run build:web

typecheck: ## Run TypeScript checks across core + web
	bun run typecheck

test-core: ## Run @iching/core unit tests
	bun run test:core

test-web: ## Run @iching/web unit tests (in-memory)
	bun run test:web

test-pg: ## Run PostgreSQL integration test suite
	bun run test:pg

test: ## Run unit test suites (core + web)
	bun run test

test-all: ## Run unit tests + PostgreSQL integration tests
	bun run test && bun run test:pg

check-basic: ## Run repo-wide static hygiene checks
	bun run check:basic

gitleaks: ## Run gitleaks secret scan on repository history
	gitleaks git --redact --verbose .

pr-ci-local: ## Mirror local PR/pre-push gate (gitleaks + check-basic + typecheck + test + build)
	node scripts/pr-ci-local.mjs

ci: ## Run full CI pipeline locally (check-basic + typecheck + test + build + test-pg)
	bun run ci && bun run test:pg

db-push: ## Push Drizzle schema to configured database
	bun run db:push

db-migrate: ## Run idempotent SQL migrations in apps/web/drizzle/
	node scripts/db-migrate.mjs
