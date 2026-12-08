# Next Round

A job application tracker. Every application, interview round, task, offer,
rejection and follow-up reminder lives in one place, private to the signed-in
Freebuff account.

## Start and check

```sh
bun install
bun run dev
bun test
bun run typecheck
bun run build
```

Open the URL printed by Vite. The server binds to `0.0.0.0` for Cloud previews
and runs the Worker with a local D1 database. With no auth configuration on a
loopback origin, one clearly labelled local preview identity is used. This
fallback never applies on a hosted origin or to incomplete sign-in config.

## How it is built

- `src/client/main.tsx` — pipeline list, "Up next" reminders, detail timeline
  and the create/edit dialog.
- `src/client/style.css` — colours, typography and layout.
- `src/worker/app.ts` — the private API, ownership checks and reminders query.
- `src/worker/validate.ts` — field limits, day validation and URL normalizing.
- `src/worker/auth.ts` — Sign in with Freebuff and local preview identity.
- `src/worker/db.ts` — the D1 schema (`applications`, `entries`) and mappers.
- `src/shared/types.ts` — statuses, stage kinds, API types and limits.
- `src/shared/dates.ts` — whole-day UTC helpers used on both sides.

Applications carry a status (`saved`, `applied`, `screening`, `interview`,
`offer`, `rejected`, `withdrawn`). Each application has a timeline of entries:
recruiter screens, interviews, take-home tasks, offers, notes and follow-up
reminders. Logging a screen, interview or offer moves the status forward; any
open entry with a date becomes a reminder, and reminders on closed applications
drop out of the "Up next" strip.

Every query binds parameters and scopes ownership by the authenticated user's
`sub`. Schema initialization is idempotent; append migrations deliberately as
the app grows.

## Publish with Freebuff

1. Create/inspect the site and target preview first.
2. Enable Sign in with Freebuff using `sites_enable_auth`.
3. Provision Sites database storage as `DB` using `sites_add_storage`.
4. Build and deploy with `sites_deploy` and `deploy.json`. Sites injects the
   reserved `FREEBUFF_CLIENT_ID`, `FREEBUFF_ISSUER` and `APP_ORIGIN` bindings.

Read `node_modules/@freebuff/auth/AGENTS.md` before changing sign-in. The SDK
wraps requests before API/static fallbacks and forwards refreshed session
cookies. Never derive the canonical origin from a request Host. Private routes
authenticate every request, key records by `sub`, reject foreign-origin
mutations and return private/no-store responses. Missing setup is an error,
never anonymous access to hosted data.

## Verify before publishing

`bun test` uses a real local D1 database through Miniflare to verify CRUD,
two-user isolation, signed-out refusals, origin checks, status progression,
reminder behaviour and validation. Test identities are injected into the app
factory only; the shipped Worker always uses the SDK.
