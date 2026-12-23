# TAN-30 · Private sharing proposal

**Design and offline reference tests only.** The planner remains local. No service, sign-in, upload, queue worker, invite link or deployment is enabled. The reference model in `tools/sync/resolver.mjs` uses synthetic in-memory state.

## Consent and boundary

Sharing starts disabled for each project. An owner selects a destination, a public-facing alias and individual accepted drawings. Show the exact projected JSON, count, byte size, recipients and a preview on a blank coordinate grid. Names, stop names and geometry can themselves identify a city. Allow redaction or exclusion before approval. Pin the approved projection and selection in the local project. New items, changed labels and expanded scope require approval. Offer a separate opt-in to keep geometry changes on those selected items synchronized. Deletion always requires a visible confirmation. Pause stops uploads and pulls while preserving local work.

Use a separate web application and an outbound companion connection. Never expose the local HTTP server, MCP, database or game filesystem to the hosted origin. Incoming changes enter a local review layer. Only a player decision changes the accepted local plan. An agent proposal alone cannot authorize publication.

## Exact v1 data contract

| Channel | Allowed data |
| --- | --- |
| Project setup | A player-chosen alias, new random project and coordinate-frame UUIDs, and bounds [left, top, right, bottom] in [east, south] metres. Fixed axes and units belong to protocol version 1. |
| Operations | Exactly `v=1`, `projectId`, `frameId`, `grantId`, `opId`, `featureId`, `base` and `action`. A put adds `drawing`. A delete adds nothing. A resolve adds `conflictId` and `choice` of keep or apply. IDs are fresh lowercase UUIDv4 values in the shared namespace. Base is the last observed feature version, initially zero. |
| Drawing | `kind`, `name`, `mode`, `points`. Road and rail add `cubics`. Pins may add a service category. Transit adds `transport` containing only type, code, color, cargo and stops of index and name. All coordinates have two finite numbers. The reference schema fixes enums and limits. |
| Pull and control | Project, frame and grant IDs plus a committed sequence cursor and bounded page size. Separate owner actions can use recipient identity, role, expiry and revocation target. Session credentials belong only to the authenticated transport. |

Build projections field by field. Reject unknown or misplaced fields, invalid geometry and oversized requests at ingress. Block local IDs, timestamps, notes, reasons, analysis, save or snapshot metadata, names of local files, raw saves, network extracts, textures, thumbnails, catalogs and playsets. The server may hash the approved projection for immutable checkpoints. Local save hashes stay local. Derived tiles need a future contract and separate consent. A blank coordinate grid is the v1 backdrop.

## Identity and access

Use an established identity provider with OIDC authorization code and PKCE. Prefer browser sign-in with a server session and device authorization through the system browser for the companion. Use short-lived credentials and OS credential storage. Use HTTPS with managed TLS and provider-managed encryption for databases and backups. The operator can read authorized payloads under this design. A requirement for end-to-end confidentiality would need a separate design.

Start with private owner-only projects. Add verified, single-use, expiring invitations for editors and viewers. Viewers can read approved heads. Editors can publish and resolve changes. Owners additionally manage membership, exports and project deletion. Derive identity from the authenticated session and enforce project membership, role, grant and device status on **every** read, subscription, write and retry, backed by tenant-scoped database policies. Revoke grants, sessions, pending invites and active streams immediately. Issue fresh grant IDs on rejoin. Offline copies already downloaded cannot be recalled.

## Offline and conflict rules

1. Persist an approved operation and its immutable ID in the same local transaction as its outbox entry. Keep separate queues by account, project and grant. Allow one in-flight operation per feature. Preserve subsequent local edits as drafts until the preceding acknowledgment. Independent features can progress.
2. Retry a timeout or transient failure with backoff and jitter using the same ID and content. For authorization failure freeze the queue. On a frame change require a fresh pull and review. Never silently switch projects or rebase stale edits. Keep rejected items locally with their reason.
3. In one serialized server transaction check authorization first. Bind the project-scoped ID to the authenticated subject and canonical validated payload digest. Return the original receipt on exact replay. Reject changed payloads, future bases or reused IDs. Commit head, conflict, receipt and ordered change event atomically. An acknowledgment is not a pull cursor. Advance the pull cursor only after a whole ordered page is installed locally.
4. Identical content converges. Concurrent distinct writes retain the current head and create one visible conflict copy keyed by operation ID. A stale deletion becomes a pending delete intent. Show both versions, and resolve explicitly against the latest head. A manual merge first creates an approved fresh edit. Close superseded conflicts with keep.
5. Deletion stores a versioned tombstone without drawing content. An offline edit cannot resurrect the ID. Recover it as a new approved feature. Retain tombstones and replay receipts for the project lifetime. Rotate the frame and require a full resync before any history compaction that invalidates replay.

Owner export should contain a versioned manifest, approved frames and heads, versions, tombstones, pending conflicts, cursor and integrity checksums. Exclude credentials, membership grants and raw local state. Validate schema, counts, references and integrity in staging. Preview and restore into a fresh private project with new identifiers, remapped conflicts, no invitations and an empty outbox. Leave the original intact. Project deletion revokes access first, purges stored payloads and expires backups on a disclosed schedule.

## Acceptance gates

Run `node --test tools/sync/resolver.test.mjs`. The model exercises projection, nested rejection, retries after a later edit, duplicate conflict delivery, concurrent resolution, both delete/edit orders, tombstone recovery and denied replays after revocation. It trusts a supplied authenticated subject and membership map.

Before enabling sharing, separately demonstrate crash recovery across outbox and acknowledgment boundaries, transaction races, cursor pagination during writes, project isolation on reads and streams, device revocation during an upload, export/restore with a conflicting copy, corrupted export rejection and confirmed project deletion. None of those hosted behaviors are implemented here.
