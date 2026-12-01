/**
 * Credential snapshots: the Loomy sign-in sessions this plugin keeps for itself.
 *
 * Until now every chat request re-read Loomy's own renderer cache, so clearing
 * that cache, moving machines or losing the LevelDB log left the plugin with no
 * credential at all. A snapshot copies one account's session into DSH's own
 * credential service (`ctx.credentials`), keyed by account, so the plugin can
 * keep serving requests from what the user last pulled in.
 *
 * The service is a Cordis service that the caller injects, but every helper
 * here takes a narrow {@link LoomyCredentialStore} instead: the encoding and
 * the resolution order stay pure and testable without a running host.
 *
 * @module dsh-loomy-connect/credentials
 */

import type { LoomyCredential } from './auth.ts'

/** Record-key prefix; the rest of the key is the account's `userId`. */
export const LOOMY_CREDENTIAL_KEY_PREFIX = 'loomy:account:'

/** One account's saved sign-in, as it is stored and as the card displays it. */
export interface LoomyCredentialSnapshot {
  session: string
  userId: string
  /** Already-masked phone number, for display only. */
  maskedPhone?: string
  /** ISO timestamp of the pull that wrote this snapshot. */
  savedAt: string
}

/**
 * The slice of `ctx.credentials` this module needs.
 *
 * Only the record half is used: a Loomy session is an authorization grant this
 * plugin holds, not something layered from the environment. Structural typing
 * keeps the real service assignable while the tests supply a plain map.
 */
export interface LoomyCredentialStore {
  readRecord(key: string): Promise<{ kind: string; payload: unknown } | undefined>
  modifyRecord(
    key: string,
    mutate: (current: { kind: string; payload: unknown } | undefined) => Promise<{ kind: string; payload: unknown } | undefined>,
  ): Promise<{ kind: string; payload: unknown } | undefined>
  deleteRecord(key: string): Promise<void>
  listRecords(): Promise<readonly { key: string }[]>
}

/** The record key one account's snapshot lives under. */
export function loomyCredentialKey(userId: string): string {
  return `${LOOMY_CREDENTIAL_KEY_PREFIX}${userId.trim()}`
}

/** The account a record key belongs to, or `undefined` for a foreign record. */
export function userIdFromCredentialKey(key: string): string | undefined {
  if (!key.startsWith(LOOMY_CREDENTIAL_KEY_PREFIX)) return undefined
  const userId = key.slice(LOOMY_CREDENTIAL_KEY_PREFIX.length).trim()
  return userId === '' ? undefined : userId
}

/**
 * Read one stored payload back into a snapshot.
 *
 * A payload that lost its session or its userId is unusable and reported as
 * absent, the same way `parseLoomyAuth` treats a half-written cache entry.
 */
export function parseCredentialSnapshot(payload: unknown): LoomyCredentialSnapshot | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  const record = payload as Record<string, unknown>
  const session = typeof record.session === 'string' ? record.session.trim() : ''
  const userId = typeof record.userId === 'string' ? record.userId.trim() : ''
  if (session === '' || userId === '') return undefined
  const maskedPhone = typeof record.maskedPhone === 'string' ? record.maskedPhone.trim() : ''
  const savedAt = typeof record.savedAt === 'string' ? record.savedAt.trim() : ''
  return {
    session,
    userId,
    ...maskedPhone === '' ? {} : { maskedPhone },
    savedAt,
  }
}

/**
 * Snapshot a live credential into a stored record.
 *
 * The payload keeps the session verbatim: it is a grant this plugin presents on
 * every request, so it cannot be masked. Only the card's copy of the snapshot
 * is masked, and that happens on the host side of the status route.
 */
export function toCredentialRecord(snapshot: LoomyCredentialSnapshot): { kind: 'grant'; payload: unknown } {
  return {
    kind: 'grant',
    payload: {
      session: snapshot.session,
      userId: snapshot.userId,
      ...snapshot.maskedPhone === undefined ? {} : { maskedPhone: snapshot.maskedPhone },
      savedAt: snapshot.savedAt,
    },
  }
}

/** Write or replace every given account's snapshot; returns what was written. */
export async function saveCredentialSnapshots(
  store: LoomyCredentialStore,
  credentials: readonly LoomyCredential[],
  savedAt: string,
): Promise<LoomyCredentialSnapshot[]> {
  const written: LoomyCredentialSnapshot[] = []
  for (const credential of credentials) {
    const snapshot: LoomyCredentialSnapshot = {
      session: credential.session,
      userId: credential.userId,
      ...credential.maskedPhone === undefined ? {} : { maskedPhone: credential.maskedPhone },
      savedAt,
    }
    await store.modifyRecord(loomyCredentialKey(snapshot.userId), async () => toCredentialRecord(snapshot))
    written.push(snapshot)
  }
  return written
}

/** One account's snapshot, or `undefined` when nothing was pulled for it. */
export async function readCredentialSnapshot(
  store: LoomyCredentialStore,
  userId: string,
): Promise<LoomyCredentialSnapshot | undefined> {
  const record = await store.readRecord(loomyCredentialKey(userId))
  if (record === undefined) return undefined
  return parseCredentialSnapshot(record.payload)
}

/** Every readable snapshot, newest pull first. */
export async function listCredentialSnapshots(store: LoomyCredentialStore): Promise<LoomyCredentialSnapshot[]> {
  const snapshots: LoomyCredentialSnapshot[] = []
  for (const entry of await store.listRecords()) {
    if (userIdFromCredentialKey(entry.key) === undefined) continue
    const record = await store.readRecord(entry.key).catch(() => undefined)
    if (record === undefined) continue
    const snapshot = parseCredentialSnapshot(record.payload)
    if (snapshot !== undefined) snapshots.push(snapshot)
  }
  return snapshots.sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt))
}

/** Drop one account's snapshot; removing an absent one is a no-op. */
export async function deleteCredentialSnapshot(store: LoomyCredentialStore, userId: string): Promise<void> {
  await store.deleteRecord(loomyCredentialKey(userId))
}

/**
 * The snapshot a chat request should run as, chosen snapshot-first.
 *
 * `activeUserId` is the account picked in the card. When it has a snapshot that
 * snapshot wins; otherwise the newest snapshot is used, which is what makes a
 * pull meaningful for the account the user last signed in on. Returning
 * `undefined` means nothing has been pulled yet and the caller must fall back to
 * Loomy's live cache.
 */
export async function readSnapshotFor(
  store: LoomyCredentialStore,
  activeUserId: string | undefined,
): Promise<LoomyCredentialSnapshot | undefined> {
  const chosen = activeUserId?.trim()
  if (chosen !== undefined && chosen !== '') {
    const snapshot = await readCredentialSnapshot(store, chosen)
    if (snapshot !== undefined) return snapshot
  }
  const snapshots = await listCredentialSnapshots(store)
  return snapshots[0]
}

/** Project a snapshot down to the credential shape the request path expects. */
export function snapshotToCredential(snapshot: LoomyCredentialSnapshot): LoomyCredential {
  return {
    session: snapshot.session,
    userId: snapshot.userId,
    ...snapshot.maskedPhone === undefined ? {} : { maskedPhone: snapshot.maskedPhone },
  }
}
