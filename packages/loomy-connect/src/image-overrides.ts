/**
 * Per-model image-input overrides, persisted by the plugin itself.
 *
 * Loomy's catalog decides whether a model declares image input, but the
 * declaration is not always right (e.g. a text-only row for a model that in
 * fact accepts images). This module stores the user's correction as
 * `{ "<modelId>": boolean }` in a plugin-owned JSON file under `~/.loomy/`,
 * read fresh per catalog rebuild and written atomically on change.
 *
 * The file is deliberately NOT plugin Config: settings writes validate every
 * mutation path against volatile nodes (the composer-buttons 0.2.8 lesson),
 * and a local file survives catalog refreshes by construction.
 *
 * @module dsh-loomy-connect/image-overrides
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** Environment override for the storage file (tests and non-standard installs). */
export const LOOMY_IMAGE_OVERRIDES_FILE_ENV = 'LOOMY_IMAGE_OVERRIDES_FILE'

/** Default storage path: `~/.loomy/config/image-overrides.json`. */
export function defaultImageOverridesPath(): string {
  const override = process.env[LOOMY_IMAGE_OVERRIDES_FILE_ENV]
  if (override !== undefined && override.trim() !== '') return override
  return join(homedir(), '.loomy', 'config', 'image-overrides.json')
}

/** `modelId -> supportsImages`; an absent key means "follow the catalog". */
export type ImageOverrideMap = Record<string, boolean>

/** Parse persisted JSON into a clean map; anything malformed becomes empty. */
function parseOverrides(text: string): ImageOverrideMap {
  try {
    const document: unknown = JSON.parse(text)
    if (typeof document !== 'object' || document === null || Array.isArray(document)) return {}
    const result: ImageOverrideMap = {}
    for (const [id, value] of Object.entries(document as Record<string, unknown>)) {
      const key = id.trim()
      if (key === '' || typeof value !== 'boolean') continue
      result[key] = value
    }
    return result
  } catch { return {} }
}

/** Read the override file; a missing or unreadable file behaves as empty. */
export function readImageOverrides(path = defaultImageOverridesPath()): ImageOverrideMap {
  try {
    if (!existsSync(path)) return {}
    return parseOverrides(readFileSync(path, 'utf8'))
  } catch { return {} }
}

/** Apply overrides to one declared catalog value. */
export function overrideSupportsImages(declared: boolean, modelId: string, overrides: ImageOverrideMap): boolean {
  const value = overrides[modelId]
  return typeof value === 'boolean' ? value : declared
}

/** Persist the map atomically (tmp file + rename in the same directory). */
export function writeImageOverrides(map: ImageOverrideMap, path = defaultImageOverridesPath()): void {
  const directory = dirname(path)
  if (!existsSync(directory)) mkdirSync(directory, { recursive: true })
  const tmp = `${path}.tmp-${process.pid}`
  writeFileSync(tmp, `${JSON.stringify(map, null, 2)}\n`, 'utf8')
  renameSync(tmp, path)
}
