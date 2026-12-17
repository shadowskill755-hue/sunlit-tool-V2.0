# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Ownership of User Profiles (`/users/{userId}`)**: Only an authenticated, email-verified user (`request.auth.uid == userId && request.auth.token.email_verified == true`) can read or write their own profile document. `list` queries are disabled completely to prevent PII scraping.
2. **Lifetime Single-Use Keys (`/redeemedKeys/{keyHash}`)**: Every document ID must be a 64-char lowercase hex SHA-256 hash. A redeemed key document can only be created once (`!exists(...)`), must bind `redeemedByUid == request.auth.uid` and server timestamp `redeemedAt == request.time`, and can **never** be listed, updated, or deleted (`allow list, update, delete: if false`).
3. **Anti-Tampering Key Activation**: Activating a paid tier on `/users/{userId}` requires an explicit `keyHash` that is either newly created in the same atomic batch (`existsAfter(/databases/$(database)/documents/redeemedKeys/$(incoming().lastKeyHash))`) or untouched when editing non-tier profile fields.
4. **Write-Only Push Token Registration (`/pushTokens/{tokenHash}`)**: Devices may register or refresh their own FCM token doc keyed by its 64-char SHA-256 hash (`token` 21..399 chars, `platform == 'web'`, `updatedAt == request.time`), while `get`, `list`, and `delete` remain strictly denied to prevent token harvesting or tampering.
5. **Bounded Aggregate Bot Counters (`/botStats/global`)**: Only document ID `'global'` is accessible via `get` (`list` & `delete` denied). Counter updates enforce strict integer types, `updatedAt == request.time`, and bounded non-negative step increments (`pairedCount +1`, `activeUsers +1`, `commandsRun +5`, `ratingCount +1`, `ratingSum +5`) with no shadow fields.
6. **Validated Public Bot Reviews (`/botReviews/{reviewId}`)**: Only documents with `visibility == 'public'`, integer `rating` 1..5, `authorName` 1..60 chars, `comment` 2..280 chars, and `createdAt == request.time` can be created; `update` and `delete` are disabled; `list` enforces `resource.data.visibility == 'public'` directly in the rule.
7. **Write-Only Masked Bot Pairings (`/botPairings/{pairHash}`)**: Keyed by 64-char SHA-256 digest with masked phone string only (zero raw phone PII), immutable forever (`get, list, update, delete: if false`).
8. **Write-Only Feedback & Bug Reports (`/botFeedback/{feedbackId}`)**: Strict schema validation (`kind in ['feedback', 'bug']`, bounded strings, `visibility == 'private'`, `createdAt == request.time`), immutable forever, readable only by verified admin `shadowskill755@gmail.com`.
9. **Public Bot Announcements (`/botAnnouncements/{announcementId}`)**: Publicly readable (`visibility == 'public'`), creatable/updatable/deletable strictly by verified admin `shadowskill755@gmail.com`.

## 2. Dirty Dozen Attack Payloads (All Must Yield `PERMISSION_DENIED`)
1. Unauthenticated read of `/users/uid1`.
2. Authenticated user `uid2` attempting `get` or `list` on `/users/uid1`.
3. Creating `/users/uid1` with mismatched `uid: "uid2"`.
4. Creating `/users/uid1` with an unverified email token (`email_verified: false`).
5. Creating `/users/uid1` with an unrequested shadow field `isAdmin: true`.
6. Self-upgrading `/users/uid1` to `tierId: "pro-max"` without an atomic `/redeemedKeys/{keyHash}` record.
7. Updating `/users/uid1` with spoofed `uid` or `createdAt` overwrite.
8. Injecting a >128-char document ID or invalid path chars into `/users/{badId}`, `/redeemedKeys/{badHash}`, or `/botReviews/{badId}`.
9. Attempting to overwrite (`update`) an already-redeemed `/redeemedKeys/{keyHash}` or `/botReviews/{reviewId}` document.
10. Attempting `delete` on `/redeemedKeys/{keyHash}`, `/botStats/global`, `/botReviews/{reviewId}`, or `/botPairings/{pairHash}`.
11. Attempting `list` on `/redeemedKeys`, `/pushTokens`, `/botStats`, or `/botPairings`, or listing `/botReviews` without matching `visibility == 'public'`.
12. Submitting `/botStats/global` with decremented counters, `+999999` inflation, or forged `rating: 99` / shadow fields on `/botReviews/{reviewId}`.
