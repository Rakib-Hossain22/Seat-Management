# Live Event Ticketing Platform

## Run
    docker compose up --build
Open http://localhost:8080 for the seat map. The API is on http://localhost:4000. The database is migrated and seeded on start.

Test accounts: `customer@example.com` and `organizer@example.com`.
Password: `SEED_PASSWORD` from `.env`, or `local_dev_only` if you did not set one.

## Test
Node 22.18+ and a PostgreSQL database with "test" in its name (the tests delete its data):

    cd api && npm ci
    export DATABASE_URL=postgres://USER:PASSWORD@localhost:5432/ticketing_test DB_POOL=60
    npm run migrate && npm test && npm run typecheck

## Load another venue
    npm run seed -- path/to/venue.json
Same format as `api/seed/winter-concert.json`.

## Finished
- Part A: seat holds (TC-01 to TC-07, TC-14, TC-15)
- Part B: pricing and refund calculation (TC-08 to TC-13)

- Part D, partly: seat map with sign-in, selection, hold, price breakdown and a countdown that survives a refresh

## Unfinished
- Parts C, F, G and the worker container
- Part D: WebSocket (the map polls every 5 seconds instead), checkout, my booking with cancel, organizer dashboard
- Part E: only sign-in and "own bookings only" exist; organizer access and the hold rate limit are missing
- Cancelling a booking: the refund calculation exists, the endpoint comes with Part C
- DECISIONS.md, ANSWERS.md, PERFORMANCE.md, REVIEW.md, diagrams, hours spent

## AI use
Code in this repository was written with an AI assistant (Claude), with permission from DevsStream HR.
