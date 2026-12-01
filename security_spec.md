# Firestore Security Specification — FundedSquad 10K Instant Flex Cloud Backup

## 1. Data Invariants & Master Source of Truth

1. **Zero-Trust Ownership Isolation**: Every cloud backup record belongs exclusively to a single authenticated, email-verified user (`request.auth.uid` with `request.auth.token.email_verified == true`). No user may read, list, create, update, or delete another user's profile, trades, or daily analysis entries.
2. **Master Gate Relationship**: `/users/{userId}` is the Master Gate parent document for `/users/{userId}/trades/{tradeId}` and `/users/{userId}/dailyAnalysis/{dateKey}`. Single-document subcollection creates/updates/deletes verify parent document existence and ownership (`get(/databases/$(database)/documents/users/$(userId)).data.uid == request.auth.uid`).
3. **PII Isolation**: `/users/{userId}` stores the owner's `email`. `allow list` on `/users` is strictly `false`, and `allow get` is strictly restricted to `isVerifiedOwner(userId)`.
4. **Strict Schema & Size Boundaries**: Every string field enforces explicit `.size()` bounds; `confluences` is strictly a 5-element boolean list; document IDs are validated against `^[a-zA-Z0-9_-]{1,128}$` (or `^\d{4}-\d{2}-\d{2}$` for `dateKey`).
5. **Immutable Identity & Server Timestamps**: `uid`, `ownerId`, `id`, `date`, and `createdAt` are immutable after creation. `createdAt` must equal `request.time` on create; `updatedAt` must equal `request.time` on both create and update.
6. **Secure List Queries**: `allow list` on `trades` and `dailyAnalysis` enforces `isVerifiedOwner(userId) && resource.data.ownerId == request.auth.uid` without `get()`/`exists()` calls (zero O(n) read cost explosion).

---

## 2. The "Dirty Dozen" Adversarial Payloads (Must All Return `PERMISSION_DENIED`)

1. **Cross-User PII Read**: User B (`uid_B`) calls `get(/users/uid_A)` -> **DENIED** (PII Blanket Guard).
2. **Collection Scraping / User List**: User A calls `list(/users)` -> **DENIED** (`allow list: if false`).
3. **Unverified Email Write**: User A with `email_verified: false` attempts `create(/users/uid_A)` -> **DENIED** (Email Spoofing Guard).
4. **Shadow Field Injection on Profile**: User A updates `/users/uid_A` with `{ theme: "dark", isAdmin: true, updatedAt: SERVER_TIME }` -> **DENIED** (`hasOnly` & `affectedKeys` guard).
5. **Identity Spoofing on Trade Create**: User A creates `/users/uid_A/trades/tr_1` with `{ ownerId: "uid_B", ... }` -> **DENIED** (`data.ownerId == request.auth.uid`).
6. **Orphaned Subcollection Write**: User A creates `/users/uid_A/trades/tr_1` before `/users/uid_A` exists -> **DENIED** (Master Gate `exists()` check).
7. **ID Poisoning**: User A creates `/users/uid_A/trades/../../evil$id` or 200-char ID -> **DENIED** (`isValidId(tradeId)` regex & length guard).
8. **Array Poisoning on Confluences**: User A creates trade with `confluences: [true, "hack", false, true, true]` or 10 elements -> **DENIED** (Total Array Guard checking `size() == 5` and all 5 boolean types).
9. **Value Poisoning on Update**: User A updates `/users/uid_A/trades/tr_1` with `{ status: "HACKED_STATUS", updatedAt: SERVER_TIME }` -> **DENIED** (`isValidTrade` enum check inside `allow update`).
10. **Immutable Field Tampering**: User A updates `/users/uid_A/trades/tr_1` attempting to mutate `createdAt` or `ownerId` -> **DENIED** (`affectedKeys().hasOnly(...)` + immutability check).
11. **Client Timestamp Forgery**: User A creates `/users/uid_A/dailyAnalysis/2026-11-30` with a forged client timestamp (`createdAt: 2020-01-01`) -> **DENIED** (`incoming().createdAt == request.time`).
12. **Resource Exhaustion / Denial of Wallet**: User A creates `/users/uid_A/dailyAnalysis/2026-11-30` with a 600KB `forecastNotes` string or 800KB `forecastImg` -> **DENIED** (`.size()` limits on all strings).
