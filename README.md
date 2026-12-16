# Job Tracker

A small web app for tracking job applications through a pipeline (wishlist → applied → interview → offer / rejected), with follow-up reminders and funnel statistics.

It solves a real problem: when you are applying to many roles, it is easy to forget where you applied, what you were told, and when you promised to follow up. This app keeps all of that in one place.

- **Backend:** Node.js, using only built-in modules (`http`, `fs`, `crypto`, `node:test`)
- **Frontend:** plain JavaScript, HTML and CSS (no framework, no build step)
- **Storage:** a JSON file, written atomically
- **Dependencies:** none, so `npm install` is not needed

## Features

- Create, edit, delete and search applications (company, role, status, dates, job link, notes)
- Move an application through the pipeline from a dropdown on its card
- **Follow-up reminders:** overdue and upcoming (next 7 days) follow-ups are highlighted at the top
- **Funnel stats:** total, submitted, interview rate and offer rate
- Filter by status with live counts; debounced search across company, role and notes
- Automatic rule: moving an application out of the wishlist stamps today's date as the applied date if you did not set one
- Works in light and dark mode, and on mobile screens

## Quick start

Requires **Node.js 20 or newer**.

```bash
git clone https://github.com/Wamahigacodes/job-tracker.git
cd job-tracker
npm start
```

Open <http://localhost:3000>.

| Command | What it does |
|---|---|
| `npm start` | Run the server |
| `npm run dev` | Run with auto-restart on file changes |
| `npm test` | Run the test suite |

### Configuration

| Environment variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port to listen on |
| `DATA_FILE` | `./data/applications.json` | Where applications are stored (created on first run) |

## API

All endpoints exchange JSON. Errors look like `{ "error": "message" }`; validation errors add `"details": { "field": "message" }`.

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Liveness check |
| `GET` | `/api/applications?status=&q=` | List applications (newest update first), optionally filtered |
| `POST` | `/api/applications` | Create an application (`company` and `role` required) |
| `GET` | `/api/applications/:id` | Fetch one application |
| `PATCH` | `/api/applications/:id` | Update any subset of fields |
| `DELETE` | `/api/applications/:id` | Delete an application (204) |
| `GET` | `/api/stats` | Counts, interview/offer rates, overdue and upcoming follow-ups |

Example:

```bash
curl -X POST localhost:3000/api/applications \
  -H 'Content-Type: application/json' \
  -d '{"company":"Safaricom","role":"QA Intern","status":"applied","followUpOn":"2026-12-24"}'
```

Application fields: `company`, `role`, `status` (`wishlist | applied | interview | offer | rejected`), `appliedOn` and `followUpOn` (`YYYY-MM-DD`), `url` (http/https only), `notes` (max 2000 characters).

## Project structure

```
job-tracker/
├── server.js            Entry point: wires the store to the HTTP server, graceful shutdown
├── src/
│   ├── app.js           Request handler: routes, JSON body parsing, static files, error mapping
│   ├── router.js        Minimal router with path params and 404 vs 405 handling
│   ├── validate.js      Input validation and normalisation (whitelist, dates, URLs)
│   ├── rules.js         Business rules that need the current record
│   ├── stats.js         Pipeline statistics and follow-up reminders (pure functions)
│   └── store.js         JSON-file repository with atomic, serialised writes
├── public/
│   ├── index.html       Page shell and the add/edit dialog
│   ├── app.js           Front end: state, rendering, API calls
│   └── styles.css       Responsive styling with light/dark themes
└── test/                Unit and HTTP integration tests (node:test)
```

## Design decisions

**No framework, no dependencies.** The app is small enough that Express would add more surface area than value. The router is about 40 lines, and the whole project can be read in one sitting. For a larger app I would reach for Express or Fastify.

**Validation is separate from business rules.** `validate.js` is stateless (is this payload well formed?). `rules.js` needs the existing record (should the applied date be stamped?). Keeping them apart makes each easy to test.

**Pure functions where possible.** `computeStats` and `applyRules` take the current date as an argument instead of reading the clock, so tests are deterministic.

**Safe persistence.** The store writes to a temp file and renames it over the real file (rename is atomic), so a crash cannot corrupt data. Writes are queued so concurrent requests cannot overwrite each other, and a failed write rolls back the in-memory change.

**Dependency injection.** `createApp({ store, publicDir, today })` receives its collaborators, which lets the integration tests start a real server on a random port with a temp file and a frozen date.

**Security basics.**
- The front end never uses `innerHTML` with user data, so stored text cannot run as script.
- Only `http(s)` job links are accepted (no `javascript:` URLs).
- Request bodies are capped at 100 KB.
- The server sends a Content-Security-Policy, `nosniff` and `no-referrer` headers.
- Static file serving is guarded against path traversal.
- Request payloads are whitelisted, so clients cannot set `id` or timestamps.

## Testing

```bash
npm test
```

The suite covers validation edge cases (impossible dates, bad URLs), the statistics maths, the store (persistence across restarts, concurrent writes, rollback on failure) and the HTTP API end to end (status codes, filtering, malformed JSON, oversized bodies, path traversal).

## Known limitations and ideas

- **Single user, no authentication.** It is designed to run locally or on a private machine. Multi-user support would need accounts and a real database (SQLite or PostgreSQL).
- **JSON file storage** rewrites the whole file on each change. That is fine for hundreds of applications, not for millions.
- **Status is a single current value**, so "interview rate" means "currently at interview or offer stage", not "ever reached an interview". Storing a status history would allow a true funnel.
- **Dates use the server's local timezone** for "today".
- Ideas: status history timeline, CSV export, email or calendar reminders, drag-and-drop board view.

## License

MIT
