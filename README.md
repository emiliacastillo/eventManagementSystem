
# Event Management System (Fastify + Node.js)

Production-ready improvements for the take-home assignment.

## Quick start

```bash
npm i
npm start      # runs Fastify server on http://localhost:3000 and starts MSW mock
```
## Run Unit Tests
```bash
npm run test
npm run test:watch     # runs Unit test 
```
**Environment File**        
- .env should have 
```bash
# Redis configuration (if you want to switch later)
#REDIS_URL=rediss://<user>:<pass>@<host>:<port>

# Example for local dev 
USE_REDIS_MOCK=true
REDIS_URL=redis://localhost:6379
NODE_ENV=dev
```

**Documentation**
 http://localhost:3000/docs/static/index.html

**API**
URL - http://localhost:3000

- `GET /getUsers`
- `GET /getEvents`
- `GET /getEventsByUserId/:id`
- `POST /addEvent` (body: `{ "name": "hello", "userId": "3" }`)
- `GET /health`
- `GET /_internal/circuit` – observe circuit breaker state

## Changes Included

1) Parallel fetch with concurrency cap (10) for `/getEventsByUserId/:id`
2) Custom circuit breaker and retry with backoff for `/addEvent`
3) Health endpoint and circuit diagnostics
4) Modern ESM config and scripts.
5) Redis Cache local
6) Swagger Documentation   
7) Unit test to validate all the functionalities 

## Validate

- Add many events → call `/getEventsByUserId/:id` → should be much faster.
- Spam `/addEvent` → see circuit `OPEN` in `/_internal/circuit`, then `HALF_OPEN` and `CLOSED`.

**Autor**
Emilia Castillo – Senior Software Engineer
emiliamariacastillo026@gmail.com

 Node.js | Fastify | Redis