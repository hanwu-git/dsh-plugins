/**
 * Read Loomy 2.0's on-disk model catalog as an offline rate source.
 *
 * Loomy 2.0 keeps the authoritative catalog — the very one its own UI reads —
 * at `<userData>/cache/official-models/models.json` (a plain JSON file, NOT a
 * SQLite database). It carries `display_multiplier`, `token_pricing` and
 * `image_pricing` for every model, so reading it needs no network and no
 * credentials. This module is strictly read-only.
 *
 * @module dsh-loomy-connect/local-catalog
 */

import { existsSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseLoomy2Catalog, type LoomyModel } from './catalog.ts'

/** Override for non-standard installs. */
export const LOOMY2_CATALOG_FILE_ENV = 'LOOMY2_CATALOG_FILE'

/** Candidate `models.json` paths, most-likely first. */
export function defaultLoomy2CatalogCandidates(): string[] {
  const relative = join('cache', 'official-models', 'models.json')
  return [
    join(homedir(), '.loomy', relative),
    join(homedir(), 'Library', 'Application Support', 'loomy', relative),
  ]
}

/** Explicit override → first existing candidate → primary default. */
export function defaultLoomy2CatalogPath(): string {
  const override = process.env[LOOMY2_CATALOG_FILE_ENV]
  if (override !== undefined && override.trim() !== '') return override
  for (const candidate of defaultLoomy2CatalogCandidates()) {
    if (existsSync(candidate)) return candidate
  }
  return defaultLoomy2CatalogCandidates()[0]
}

interface CachedCatalog {
  fingerprint: string
  value: readonly LoomyModel[] | undefined
}

let cache: CachedCatalog | undefined

function fingerprint(path: string): string {
  try {
    const stat = statSync(path)
    return `${stat.mtimeMs}:${stat.size}`
  } catch { return 'missing' }
}

/**
 * Read and normalize the 2.0 catalog. Rejects stale/incompatible versions and,
 * when `userId` is given, a row belonging to a different account.
 *
 * Returns `undefined` on any problem so callers can fall through to the next
 * source without special-casing errors.
 */
export async function readLoomy2Catalog(userId?: string): Promise<readonly LoomyModel[] | undefined> {
  const path = defaultLoomy2CatalogPath()
  const key = fingerprint(path)
  if (cache !== undefined && cache.fingerprint === key) return cache.value
  let value: readonly LoomyModel[] | undefined
  try {
    const document: unknown = JSON.parse(await readFile(path, 'utf8'))
    if (typeof document === 'object' && document !== null) {
      const record = document as Record<string, unknown>
      const account = record.account as Record<string, unknown> | undefined
      const validVersion = record.version === 2 || record.version === '2'
      const accountMatches = userId === undefined
        || account === undefined
        || account.userId === undefined
        || account.userId === userId
      const checkedAt = typeof record.checkedAt === 'number' ? record.checkedAt : NaN
      if (validVersion && accountMatches && Number.isFinite(checkedAt) && Array.isArray(record.value)) {
        // Feed the raw `value[]` back through the same 2.0 parser by wrapping
        // it in the `{data}` shape it expects.
        const parsed = parseLoomy2Catalog(JSON.stringify({ data: record.value }))
        if (parsed.length > 0) value = parsed
      }
    }
  } catch { value = undefined }
  cache = { fingerprint: key, value }
  return value
}

/** Drop the memoized read (used by the status route's refresh). */
export function resetLoomy2CatalogCache(): void {
  cache = undefined
}
