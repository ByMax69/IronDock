.PHONY: demo up down build build-multiarch test-backend dev-backend dev-frontend

demo:
	docker compose -f docker-compose.yml -f docker-compose.demo.yml up --build

up:
	docker compose up -d --build

down:
	docker compose down

build:
	docker build -t irondock:1.0.0 .

build-multiarch:
	docker buildx build --platform linux/amd64,linux/arm64 -t irondock:1.0.0 .

test-backend:
	cd backend && pytest -v

dev-backend:
	cd backend && MOCK_MODE=true IRONDOCK_ENV=development uvicorn app.main:app --reload --port 8000

dev-frontend:
	cd frontend && npm run dev
