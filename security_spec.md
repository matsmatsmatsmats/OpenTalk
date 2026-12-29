# Security Specification — Firestore Chat Backup

## Data Invariants
1. Every document under `/users/{userId}/chats/{chatId}` belongs strictly to the verified Firebase Auth user `request.auth.uid == userId`.
2. Every message under `/users/{userId}/chats/{chatId}/messages/{messageId}` must have a matching parent chat document (`existsAfter` on create, `exists` on list).
3. All IDs (`userId`, `chatId`, `messageId`, `data.id`, `data.chatId`, `data.ownerUid`) must match `^[a-zA-Z0-9_\-]+$` and be `<= 128` chars.
4. No shadow/ghost fields are allowed (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update).
5. `ownerUid`, `id`, `chatId`, and `createdAt` are immutable after creation.
6. `updatedAt` must always equal `request.time`.
7. Strings and arrays are strictly bounded (`name <= 80`, `text <= 4000`, `participants <= 50`, `participantNames <= 50`, `attachments <= 10`).
8. Unverified users (`email_verified != true`) and unauthenticated callers are denied all access.

## Adversarial Payloads ("Dirty Dozen")
1. Unauthenticated read of `/users/u1/chats/public` -> DENIED.
2. Verified user `u2` reading `/users/u1/chats/public` -> DENIED.
3. Unverified email user `u1` creating `/users/u1/chats/public` -> DENIED.
4. Spoofed `ownerUid: "u2"` inside `/users/u1/chats/c1` -> DENIED.
5. Shadow field `{ ..., isAdmin: true }` on chat create -> DENIED.
6. Shadow field `{ ..., role: "mod" }` on message update -> DENIED.
7. Oversized `chatId` (1.5KB string) -> DENIED by `isValidId`.
8. Oversized `text` (> 4000 chars) on message create -> DENIED.
9. Oversized `attachments` list (> 10 items) -> DENIED.
10. Orphaned message created without parent chat document -> DENIED by `existsAfter`.
11. Mutating immutable `createdAt` or `ownerUid` on update -> DENIED.
12. Client-forged `updatedAt` not matching `request.time` -> DENIED.
