# Security Spec — RiffForge Firestore

## Data Invariants
1. **Users (`/users/{userId}`)**: Keyed by `request.auth.uid`. Stores only public display metadata (`uid`, `displayName`, `photoURL`, `totalScore`, `songsPlayed`, `createdAt`, `updatedAt`). Zero PII (no email/phone/address).
2. **Songs (`/songs/{songId}`)**: Lightweight catalog metadata. `ownerUid` must equal `request.auth.uid` on create and remain immutable. `createdAt == request.time` on create; `updatedAt == request.time` on update. `source` must be one of `['official', 'community', 'ai']`. `difficulties` bounded to `<= 4`.
3. **Song Charts (`/songs/{songId}/charts/{difficulty}`)**: `difficulty` must be one of `['easy', 'medium', 'hard', 'expert']`. Master Gate verifies parent `/songs/{songId}` exists and `ownerUid == request.auth.uid` for any write. `notes` bounded to `<= 4000`, `sections` bounded to `<= 64`.
4. **Leaderboard (`/songs/{songId}/leaderboard/{entryId}`)**: Parent `/songs/{songId}` must exist. `uid` must equal `request.auth.uid`. `score` bounded `0..5000000`, `accuracy` bounded `0..100`, `stars` bounded `0..5`. Entries are immutable once submitted (`update`/`delete` denied).

## Dirty Dozen Payloads (Must All Yield PERMISSION_DENIED)
1. Unauthenticated write to `/songs/song1`.
2. Creating `/users/otherUid` with `uid != request.auth.uid`.
3. Shadow field `isAdmin: true` injected on `/users/{uid}` create.
4. Song create with forged `ownerUid` pointing to another player.
5. Song create with client-forged `createdAt` not equal to `request.time`.
6. Song create with `title` > 120 chars (resource exhaustion).
7. Song update trying to mutate immutable `ownerUid` or `createdAt`.
8. Song update injecting shadow field `featured: true`.
9. Song chart write to a non-existent parent `songId`.
10. Song chart write by a non-owner user.
11. Leaderboard entry with `score: 999999999` or `accuracy: 150`.
12. Leaderboard entry update attempt to alter an existing score.
