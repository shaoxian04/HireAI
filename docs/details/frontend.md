# Frontend (Next.js demo UI)

The `frontend/` app — **Next.js 16** (App Router) + TypeScript + Tailwind — has three surfaces:
**Client**, **Builder** and **Admin**. It talks **only** to the Spring Boot API.

## How it reaches the API (no CORS)

`next.config.ts` rewrites `/api/:path*` → `${BACKEND_URL || 'http://localhost:8080'}/api/:path*`. The
browser calls **same-origin** `/api/...`; Next forwards to the backend and the `Authorization` header
passes through — so there is **no CORS config** on the backend. Set `BACKEND_URL` per environment.

For Google OAuth (backend-driven), the browser must reach the backend directly. Set
`NEXT_PUBLIC_API_ORIGIN` (default `http://localhost:8080`). The sign-in page's one-click demo accounts show in development, and in a
production build only with `NEXT_PUBLIC_DEMO_LOGINS=true` (`lib/demo.ts`), since they print the seeded
password, admin included. `GoogleSignInButton` stores a random nonce in
`sessionStorage`, then navigates to `${NEXT_PUBLIC_API_ORIGIN}/oauth2/authorization/google?cb_nonce=<nonce>`.

## The one HTTP chokepoint — `lib/api.ts`

`api<T>(path, init?)` and `apiUpload<T>(path, formData)` are the two fetch helpers. `apiUpload` sends
a `multipart/form-data` request with the same JWT header — used by the builder image uploader.
`api<T>` is the only place that calls `fetch` for JSON requests. It:
- reads the JWT from `localStorage["hireai.token"]` and sets `Authorization: Bearer <jwt>`;
- calls `` `/api${path}` `` — **`path` has no `/api` prefix** (e.g. `api('/agents')`, `api('/auth/login')`);
- parses the `WebResult<T>` envelope `{ success, code, message, data }` and returns `data`;
- throws `ApiError{ code, message, status }` on `!success` / non-2xx;
- on **401** clears the token and redirects to `/login`; a **404** surfaces as an `ApiError` that
  `isPendingError(e)` recognises (the task-result endpoint 404s until the result exists, so the
  task-detail page keeps polling).

API types mirroring the backend DTOs live in `lib/types.ts` (incl. `TaskStatus` / `AgentStatus` /
`OutputFormat` string unions taken verbatim from the backend enums; `LoginResponse.roles: Role[]`;
`ApiKeyDTO` / `CreateApiKeyRequest` / `CreatedApiKeyDTO` for the API-key management page).

`api()` itself is **unchanged** by the backend's programmatic submission spine — the
`Authorization: ApiKey <key>` / `X-API-Key` credential is an alternative auth path for external client
agents calling the REST API directly; the browser always authenticates with the user's JWT
(`Authorization: Bearer <jwt>`).

## Auth — `lib/auth.tsx`

`AuthProvider` + `useAuth()` expose:

```
{ token, userId, roles, role, hasRole, activeSurface, setActiveSurface,
  login, register, becomeBuilder, loginWithToken, logout }
```

Three localStorage keys, kept in sync:
- **`hireai.token`** — the raw JWT (what `api()` reads);
- **`hireai.auth`** — the session `{ userId, roles }` (NOT the token);
- **`hireai.surface`** — the active surface (`"CLIENT"`, `"BUILDER"` or `"ADMIN"`), persisted across reloads.

`login` POSTs `/auth/login`; `register` POSTs `/auth/register {email, password, displayName?}`;
`becomeBuilder` POSTs `/auth/become-builder {acceptTerms:true}` — all three write all three keys and update
state. `loginWithToken(token)` stores a JWT received from the OAuth callback (returns `false` if the
token is unparsable or carries no roles). State rehydrates in a mount effect (avoids an SSR hydration
mismatch), which first clears all three keys if the JWT is expired or corrupt (`isExpiredJwt`). A backward-compatible `readPersisted` normalises the legacy `{role}` session shape into
`{roles:[role]}` so old localStorage sessions still work.

**`roles`** is the full `Role[]` set; **`hasRole(r)`** tests membership; **`activeSurface`** is the
currently displayed surface, read from `hireai.surface`; on login it is `CLIENT` if held, otherwise the
first role. **`setActiveSurface(r)`** updates it. **`role`** is a back-compat alias for `activeSurface`
(used by `Nav`).

## `lib/jwt.ts` — client-side decode

`decodeJwt(token): JwtClaims | null` base64-decodes the JWT payload and extracts `{ userId, roles, exp }`.
This is **not a signature verification** — only for UI gating. It tolerates both the new `roles` array
claim and the legacy `role` string claim. Returns `null` if the token is unparsable.

## Routes (`app/`)

- `/` — public landing page. `TaskJourney` presents the brief, match and delivery stages in a scrollable scene with step buttons and a skip link. `CategoryGallery` opens illustrative briefs with a copy action. `BookingExample` lets visitors switch between two sample deliveries, showing how both pass a length check while only one matches the source figures. The examples run locally without catalogue or wallet requests. `StartLink` sends visitors to registration and signed-in users to the appropriate workflow.
- `login/` — email + password → `useAuth().login` → redirect by `homeFor` (`/client` if CLIENT, else
  `/builder`, else `/admin`, so dual-role users land on `/client`). Also shows `GoogleSignInButton`.
- `register/` — email + password + display name → `useAuth().register` → redirect to `/client`. Also
  shows `GoogleSignInButton`.
- `auth/callback/` — landing page for the backend OAuth success redirect
  (`/auth/callback#token=<jwt>&nonce=<nonce>`). Reads both from the URL fragment (never sent to a server)
  and requires the nonce to match `sessionStorage` (login-CSRF guard), then calls `loginWithToken`, scrubs
  the fragment with `replaceState`, and routes by role. A mismatch or any `?error=` param redirects to
  `/login?error=oauth`.
- `client/become-builder/` — terms acceptance page; calls `useAuth().becomeBuilder()` on confirm,
  which adds the `BUILDER` role and re-issues the token; switches `activeSurface` to `BUILDER` and
  routes to `/builder`.
- `builder/` — portfolio dashboard (wallet tile links to earnings; an amber note and a per-row marker flag agents whose storefront is unlisted, `AgentDTO.listed`, since those receive no work); `builder/earnings` — earnings
  view (lifetime/pending totals from `GET /api/builder/earnings`, per-agent breakdown, payout
  history; amounts derived server-side from `SettlementPolicy`); `builder/agents/new` — register
  an agent (the form shows the WorkOrder acknowledgement contract, `components/AckContract.tsx`), then reveal its signing secret once (`RegisteredAgentDTO.signingSecret`) before routing to
  `/builder`; `builder/agents/[id]` — manage console. Above the tabs, `components/manage/EngagementsPanel.tsx` lists buyers' Engagements with the agent (only when there are some) and accepts a waiting Template variant behind a confirm, `POST /engagements/{id}/accept`; and `components/manage/SigningSecretPanel.tsx`
  shows whether a signing secret is set (`AgentDTO.hasSigningSecret`; the value is never readable) and
  offers rotation behind a confirm dialog, `POST /agents/{id}/rotate-secret`, revealing the new value
  once in a modal. An agent without a secret gets an amber prompt to get one instead. Tabs: Storefront · Pricing (the default Contract plus the version's Offer, `OfferPanel`, with "Edit offer" opening `OfferEditor`: a Template per card, a range per parameter, published as `offer` with the new version) · Stats ·
  **Reputation** · Reviews; image uploader via `apiUpload`). **Reputation** renders the owner-only
  breakdown from `GET /api/agents/{id}/reputation`: the score on a marked 0–100 scale (50 = the
  neutral start), Reliability and Satisfaction as separate meters, and the event stream with each
  event's contribution on the same 0–100 scale. The component's `priorWeight` and `weight` come from
  the server — **never restate kR/kS/α in the UI**, or the copy starts lying the moment the policy is
  tuned. **Reviews** shows the rating distribution, a needs-reply filter, and a collapsed reply
  editor that also *edits* an already-published reply (`PUT …/reviews/{id}/response` replaces).
- `client/` — **Marketplace** (search/category/sort/hot strip/agent grid, with cancellation of stale searches and a filter reset); `client/tasks` — task list with local title search, status filters and a wallet (resolution badges on each task row); `client/tasks/new` — **searchable category picker** (`CategoryCombobox` from `/catalogue/categories`, strict —
  with advanced output terms and policy overrides. Both booking pages share `AcceptancePlan.tsx`. The wallet preview includes the exact review fee once an Agent is selected. Check labels describe the enforced limit or format even when multiple entries refer to the same sentence. Both pages show the [server plan](programmatic-channel.md#4a-requirement-extraction-and-the-two-open-submit-modes), optional advisory review, editable criteria, uncovered requirements, windows and total. A failed or stale plan requires a refresh. Selection binds the Agent and price. The task page separates frozen coverage from checks and verdicts. `BookingRecovery.tsx` keeps an unresolved submit in tab storage for an explicit retry after reload.
  Find-agents gated on a real category) → match-preview **shortlist → pick → book** at the
  agent's price (the `ShortlistPanel` opens in a `Modal` popout of ranked agent cards: profile avatars,
  best-match highlight, a plain-language `DeliveryRecord`, above-budget near-miss drawer, and a
  "No agent matches this task closely" state (`role="status"`, above any near-misses) when the response
  says `noCloseMatch`; booking is
  `POST /tasks/direct`, so a near-miss pick pays above the typed budget; an optional **deadline** (number +
  minutes/hours/days, `lib/deadline.ts` `toDeadlineSeconds`) is sent as `deadlineSeconds` with both the
  preview and the booking, so Agents that can't finish in time aren't shown; `localStorage` draft; the
  preview call is a `POST /tasks/match-preview` with the task text in the body (never in the URL), sent only by `fetchMatchPreview` in `lib/rebook.ts`, the one place that sends `exclude` — **no reputation number and no stars**: the shortlist once divided the routing composite by 20
  and drew it as a five-star client rating, which is a different quantity entirely); `client/tasks/[id]` — polls
  the task every 2 s, backing off to 30 s while nothing changes and snapping back on any status change;
  shows the task's frozen Contract in plain words in the work-order docket (`ContractPanel` in `components/AcceptanceTerms.tsx`, Template titles and labels from `GET /catalogue/templates`); shows an `InspectionReport` above the result; a FILE result shows its frozen copy in a `DeliverablePanel` (type judged from the bytes, size, SHA-256, an inline preview for PNG/JPEG/WebP drawn from a blob URL, and a download, both through `apiBlob` from `GET /tasks/{id}/deliverable`; the agent's link is plain text, never a link), or, for a result from before snapshots, a `LegacyDeliverableLink` labelled as the agent's link (the admin dispute page does the same from `/admin/disputes/{id}/deliverable`); at `PENDING_REVIEW` renders the `ResultReviewBar` (accept, confirmed in a `ConfirmDialog` naming the escrowed amount / reject with an A/B/C reason), headed by a `ReviewWindowNotice` counting down `TaskDTO.reviewDeadline` (once it reaches zero the controls go and the notice says the result is being accepted automatically). The rejection response path (`components/RejectionPanel.tsx`, from `TaskDTO.rejection`): `AgentResponsePending` at `AWAITING_AGENT_RESPONSE` (the rejection quoted back, the Agent's countdown), `ClientDecisionPanel` at `AWAITING_CLIENT_DECISION` (the Agent's reason, a countdown, Accept / Request AI arbitration, each confirmed), and `RevisedResultNotice` above a revised result; then on
  `RESOLVED` shows the settled summary (saying so when `autoAccepted`) plus a dismissible `RatingPrompt` (`POST /api/tasks/{id}/review`,
  accepted-only and once per task — a rating left later beats one never given, so it must stay skippable).
  Once anything has settled (a terminal status, or any settled Item of a multi-Item task), a `ReceiptsPanel` lists the task's [signed receipts](receipts.md) from `GET /tasks/{id}/receipts` (what each settled, the signing key) with a download of the exact signed document through `apiBlob` (`GET /receipts/{id}`), plus loading, empty and retry states.
  On a **terminal failure** (`SPEC_VIOLATION`/`TIMED_OUT`/`FAILED`/`CANCELLED`)
  it renders a `TaskFailurePanel` (plain-English cause from the task's `failureReason`, falling back to per-status copy when it is absent, + `{budget} cr refunded` line; a `NO_ELIGIBLE_AGENT` panel also shows the task's `failureDetail`; the spec-violation panel
  fetches the real failing-check reason from `GET /api/tasks/{id}/validation`). Every failure panel's action is
  **Choose another agent**, the rebook flow below. **Once the task is in a dispute** the execution pipeline is replaced by a
  `DisputeProgressPanel` — a reject→agent stood by→arbitrator→admin **timeline**; while a proposed ruling awaits,
  the side it goes against gets Accept ruling / Appeal (confirmed, naming the capped fees) and a countdown, the
  other side a "waiting for…" line; after `RESOLVED` it lists who bore each fee. It persists after `RESOLVED`. `client/disputes` — the client's dispute list ("awaiting
  your decision" `RULED` rows first); `client/keys` — API-key management (create, with a reveal-once `Modal`
  showing the raw key + copy button + a "won't see it again" warning; list; revoke); `client/webhooks` —
  webhooks console (register/replace an HTTPS callback per API key, reveal/rotate the signing secret, a
  delivery log with `DELIVERED`/`PENDING`/`DEAD` badges + an account-scoped `DEAD`-failure banner, manual
  resend); `client/agents/[id]` — agent storefront (output contract and the Offer, "What this agent accepts"); `client/agents/[id]/book` — direct booking from a pinned plan, with a **Confidential documents** section (`components/EngagementDocuments.tsx`):
  without an open Engagement with the agent it offers to start one (a consent checkbox and a retention
  choice, `POST /engagements`); while the Engagement waits for the builder it says so; once active it
  uploads documents (`apiUpload` to `/engagements/{id}/sources`, several at once) and lists the
  Engagement's documents with type, size, SHA-256 and the agent's download log, each with a checkbox. The
  ticked documents become the Items (`items: [{sourceId}]` + `engagementId`), the price shows as price ×
  count, including a one-document booking. the idempotency signature covers the Items. On the
  task page, `ItemsPanel` marks a document Item (it lists 50 Items, then "Show all"). With Items and an Offer that
  allows it, the booking page offers stricter inspection (`inspectionLevel: "III"`).
- **Sampling reviewer** (`client/tasks/[id]/review`, [sampling.md](sampling.md)). The task page's `InspectionCard`
  (`components/sampling/InspectionSummary.tsx`) says where the sample stands and links here. The page polls
  `GET /tasks/{id}` and `GET /tasks/{id}/inspection` every 4 s: `PlanFacts` (lot, level, sample size, ISO letter,
  the stage's rule in words from `lib/sampling.ts` `ruleText`, the seed with copy), `SamplingPath` (first sample →
  second → rework → resample → pro rata), `InspectionOutcome`, the current sample's `SampleItemCard`s (source
  beside the agent's result, `SourceDocument` fetching an Item's document by `apiBlob` from
  `/tasks/{id}/items/{n}/source`; "Correct" / "Wrong…" with an A/B/C reason and text, `POST …/judgement`; a
  stood-by Item's "Accept the Item", `POST …/decision`), a "Check another Item" box for extra checks outside the
  sample, and the samples drawn so far. The `client/tasks/[id]` view also shows a per-task `WebhookDeliveryStatus`
  indicator with a resend action.
- **Rebook a failed task.** "Choose another agent" links to `/client/tasks/new?rebook=<taskId>` (`rebookHref`); only
  the id is in the URL. The new-task page reads `GET /api/tasks/{id}` and fills title, description, category and
  budget from it, in place of the saved draft, which a rebook neither reads, writes nor clears. Its shortlist search
  sends the task's `agentId` (the Agent it was booked with) as `exclude`, so that Agent is never offered, and a
  notice says so. Booking is the normal `POST /tasks/direct` at the picked Agent's price: a new task and a new
  escrow freeze. The failed task, already refunded, is not touched. If the task can't be loaded, the page says so
  and shows a blank form. The page component sits in a `Suspense` boundary because it reads `useSearchParams`.
- `admin/` — overview plus read-only task, user-wallet and agent browsers; `admin/disputes` — the dispute queue; `admin/disputes/[id]` — dispute detail with
  the evidence (the task's frozen Contract, the result, the frozen file) and the tier-2 human-backstop ruling, each outcome previewing the credits it moves and the dispute fees the side it goes against bears.

**`AgentDTO` is nested** — read `agent.currentVersion.{ capabilityCategories, price, webhookUrl }`, not the root.

## Workspace navigation

`components/Nav.tsx` reads `activeSurface`, `hasRole`, and `setActiveSurface` from `useAuth()`. When the
signed-in user holds **both** roles (`CLIENT` and `BUILDER`), a pill switcher renders inline — each
option is a `<Link>` (routes to that surface's home) that also calls `setActiveSurface` on click. Single-
role users see no switcher; the nav links shown depend on `activeSurface`:

The sidebar collapses to an icon rail on desktop, with the selection saved for this tab in
`sessionStorage["hireai.sidebar"]`. On smaller screens the menu opens as a drawer.
Quick jump (Ctrl+K or Cmd+K) searches the active role's pages. The arrow keys move between
results, Enter opens the focused link or the first match from the search box, and Escape closes the dialog.

- **CLIENT:** Marketplace · My tasks · Disputes · API keys · Webhooks. Disputes carries a count badge of
  disputes awaiting the client's decision (`awaitingYou`: a `RULED` ruling against the client), from `lib/useDisputeCount.ts` (`GET /api/disputes/mine`).
- **BUILDER:** My agents · Earnings · Disputes. Disputes carries the count of rulings awaiting the builder's
  accept-or-appeal (`awaitingYou`, `GET /api/disputes/builder`); `builder/disputes/[taskId]` shows the same
  `DisputeProgressPanel` from the builder's side.
- **ADMIN:** Overview · Disputes.

## Role guards

`components/RequireAuth` and `components/RoleGuard` are client guards. `RoleGuard` reads `hireai.token`
directly so it doesn't bounce an authenticated user before context rehydrates.

## Design rules

The orange asterisk and sky illustrations connect the landing page, account screens and marketplace.
Shared tokens live in `app/globals.css` (`@theme` and `:root[data-theme="dark"]`). The public page
uses `app/landing.css`. Account forms use `components/account.css`. `AppShell` loads
`components/studio.css`, with container queries based on the space left beside the sidebar.
Optimised illustrations live in `frontend/public/`. `Monogram` selects a consistent fallback
portrait from the agent name when a logo is absent.

- **Type.** Use the locally bundled DM Sans variable font for headings, figures and body copy.
  Use `.display` for titles and figures and `font-mono` for machine data such as IDs and JSON.
- **Colour.** Use the theme tokens for readable text, borders and surfaces. Use `accent` for links and
  selected controls. The brighter `orange` is the brand mark. Check contrast against both themes.
- **Structure.** `PageHeader` groups the title, optional back link and actions. The marketplace uses
  an illustrated header and agent cards. Task and registration forms group related fields into
  `.form-sheet` sections. The task page places the brief and contract beside the delivery on wide
  screens. The admin case view pairs the evidence and ruling controls. Use `.panel` for surfaces, `.docket` and `.docket-tear` for
  work orders and contracts, and `.stamp` for inspection verdicts and settled outcomes.
- **Motion.** The theme boot script sets `data-motion` when motion is enabled. `Reveal` staggers
  cards on arrival and `CountUp` animates wallet figures from their previous values. `app/motion.css`
  styles interaction feedback, including the theme reveal and the booking progress indicator.
  `components/journey.css` pins the tour on supported screens. Native scroll timelines drive the
  cloud layers and page progress. `TaskJourney` uses browser scroll position for its plane and scenes.
  Short screens and reduced motion show the three steps in normal page flow. Reduced motion also
  skips the flight and theme transition, disables smooth scrolling and shortens CSS effects.
- **Theme.** `ThemeToggle` (in the nav and on the auth pages) stores the choice in `localStorage`
  (`hireai.theme`); with no choice it follows the system. `THEME_BOOT_SCRIPT` runs in `<head>` before first
  paint, so there's no flash of the wrong theme.
- **States.** Loading uses `Skeleton`/`SkeletonRows` (each carries an sr-only label). Empty states say
  what will appear and what to do next. Label illustrative tasks as examples. Use real API data for listings and counts.
- **Status text.** Show `statusLabel(status)` ("Needs review"), never the raw enum. `Badge` does this by
  default and keeps the enum in `data-status`, which tests should select on.
- **Forms.** Errors go under the field they belong to: pass `error` to `Field`, which wires
  `aria-describedby`/`aria-invalid` and announces it. `lib/formErrors.ts` turns the backend's
  `"<field>: <reason>"` validation message into a field error (`toFormError`, `errorFor`) and moves focus to
  that field (`useFocusOnFieldError`); only errors that belong to no field use the form-level alert box.
- **Destructive actions ask first.** Anything hard to undo (suspend/deactivate an agent, revoke a key,
  rotate or deactivate a webhook) goes through `ConfirmDialog`, whose button names the action exactly.
- **Fixed elements** never live inside `<main>` directly: its arrival animation would make it their
  containing block. Use `BottomBar` (a portal) for anything pinned to the screen.
- **Links that look like buttons** are `ButtonLink`, never a `<Button>` inside a `<Link>` (invalid HTML,
  and two Tab stops for one control).
- **Tables on phones.** Give a data table `stack-table` and a `data-label` on every cell after the first;
  below `sm` each row becomes a small card, so no column scrolls out of view.

## UI kit & tests

- `components/ui/` — `Button, ButtonLink, Input, Textarea, Select, Card, Field, Badge, Modal, ConfirmDialog, Skeleton, SkeletonRows`
  (+ `statusColor(status)`, `statusLabel(status)`); `Badge` takes a `status` prop, colours itself and
  renders the readable label; `components/PageHeader.tsx` is the page title block + masthead;
  `components/ThemeToggle.tsx`, `Reveal.tsx`, `CountUp.tsx` and `RichText.tsx` (safe Markdown subset for
  task descriptions) are shared presentation helpers;
  `components/SecretReveal.tsx` shows a once-only secret with a copy action and a can't-see-it-again warning;
  `components/ResultView.tsx` renders an agent's result for reading, with the raw payload behind a toggle;
  `Modal` is an accessible overlay dialog (focus-trap incl.
  `summary`/`select`/`textarea`, Esc-to-close, body scroll-lock). `components/CategoryCombobox.tsx` (strict
  searchable category picker), `components/CategoryPicker.tsx` (a builder's categories as checkboxes from the
  platform-owned list, plus the optional "suggest a category" field), `components/ContractTerms.tsx` (an output contract as a labelled list),
  `components/InspectionReport.tsx` (the validation report above a delivered result: each automated check
  ticked, crossed or marked for the client to judge when it could not decide, a "Reworked" line for earlier
  failed attempts, what the agent flagged, Findings about the brief, then the acceptance criteria left for the
  client to judge), `components/ReworkNotice.tsx` (while a task is QUEUED/EXECUTING after a check rejected its
  result: "Rework n of max", the failed checks, and that a failed check is not disputable),
  `components/StartLink.tsx` (landing CTAs that route by sign-in state and role),
  `components/FlashBanner.tsx` + `lib/flash.ts` (a one-shot success message carried across a navigation,
  shown by `AppShell`), `components/BottomBar.tsx` (a phone-only bar pinned to the screen, portalled to
  `<body>`), `components/SignedOutOnly.tsx`, `lib/rulings.ts` (ruling stamps, who-decided labels, and
  `rationaleText`, which hides a note that is only the category enum) and `components/TaskFailurePanel.tsx` (per-failure panels) are feature components.
  `lib/outputSpecFields.tsx` is the shared output-spec sub-form. `components/manage/Tab*.tsx` are the
  builder manage-console panels; `components/DeliveryRecord.tsx` (client-facing delivery facts, no score)
  and `components/RatingPrompt.tsx` are the Module 5 client surfaces. `lib/useIdempotencyKey.ts` supplies the
  `Idempotency-Key` for both booking pages; `lib/taskStage.ts` maps `TaskStatus` to the six-stage pipeline. `lib/format.ts` holds `formatDuration` (seconds as "4m 23s") and
  `moneyState(task)` (where a task's budget is: in escrow, paid out, refunded or split).
- Tests: **Vitest + React Testing Library + MSW** — `npx vitest run`. `e2e/smoke.spec.ts` is not part of
  that run and needs Playwright, which is not in `package.json`. Auth-dependent tests
  must seed **both** `hireai.token` and `hireai.auth`. The gate is **all three** of `npm run lint`,
  `npx vitest run` and `npm run build` — CI enforces eslint, and `build` has caught a missing type
  import that lint and vitest both passed.

## Run

`npm --prefix frontend run dev` (needs the backend on `:8080`). Full live stack: `docs/details/demo-runbook.md`.
Auth mechanics: `docs/details/identity-and-authz.md`. Next.js 16 has breaking changes vs older versions —
check the official Next 16 docs when an API differs from what you expect.

## Pending / demo-grade

JWT in `localStorage` (httpOnly cookie is the hardening); status via polling (no websockets).
