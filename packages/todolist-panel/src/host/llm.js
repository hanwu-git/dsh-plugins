/**
 * Host-side LLM catalog and short-request streaming (30 s timeout).
 *
 * Model visibility follows the unified model center: `llm.listProviders()` +
 * `llm.listModels()` filtered by UMC's hidden/disabled config and the browser's
 * live UMC preferences (which are what the picker actually displays).
 */

function readVolatile(ref) {
  if (ref === undefined || ref === null) return undefined
  try {
    if (Array.isArray(ref.value)) return ref.value
    const snap = typeof ref.getSnapshot === 'function' ? ref.getSnapshot() : undefined
    if (snap && Array.isArray(snap.value)) return snap.value
    if (typeof ref === 'function') return ref()
  } catch { /* ignore */ }
  return undefined
}

function umcFilters(ctx, clientUmc) {
  const disabled = new Set()
  const hidden = new Set()
  try {
    const cfg = ctx.config?.resolveConfigByPackage?.('dsh-unified-model-center')
    for (const p of readVolatile(cfg?.disabledProviders) || []) disabled.add(String(p))
    for (const key of readVolatile(cfg?.hidden) || []) hidden.add(String(key))
  } catch { /* UMC not installed */ }
  for (const p of clientUmc?.disabledProviders || []) disabled.add(String(p))
  for (const key of clientUmc?.hidden || []) hidden.add(String(key))
  return { disabled, hidden }
}

const catalogCache = new Map()
const CATALOG_TTL_MS = 60 * 1000

export async function modelCatalog(ctx, clientUmc = {}) {
  const llm = ctx.get('llm')
  if (!llm || typeof llm.listProviders !== 'function') {
    return { groups: [], current: null, error: 'llm-unavailable' }
  }
  const { disabled, hidden } = umcFilters(ctx, clientUmc)
  const cacheKey = `${[...disabled].sort().join(',')}|${[...hidden].sort().join(',')}`
  const cached = catalogCache.get(cacheKey)
  if (cached && Date.now() - cached.at < CATALOG_TTL_MS) return cached.value
  const providers = Array.from(llm.listProviders() || [])
  const groups = await Promise.all(providers.map(async (p) => {
    const id = String(p?.id ?? p?.providerId ?? '')
    if (!id || disabled.has(id)) return null
    let models = []
    try {
      const listed = await Promise.race([
        llm.listModels(id),
        new Promise((_, reject) => setTimeout(() => reject(new Error('catalog-timeout')), 8000)),
      ])
      const seen = new Set()
      for (const m of Array.isArray(listed) ? listed : []) {
        const mid = String(m?.id ?? m?.model ?? '')
        if (!mid || seen.has(mid) || hidden.has(`${id}::${mid}`)) continue
        seen.add(mid)
        models.push({ id: mid, name: String(m?.name || mid), context: m?.contextWindow || 0 })
      }
    } catch { /* logged-out provider or slow endpoint: keep the group empty */ }
    return { id, label: String(p?.name || p?.label || id), models }
  }))
  let current = null
  try {
    const selection = ctx.get('agentDefaultModel')?.currentSelection?.()
    if (selection && selection.provider && selection.model) {
      current = { provider: String(selection.provider), model: String(selection.model) }
    }
  } catch { /* no default model service */ }
  const value = { groups: groups.filter(Boolean), current }
  catalogCache.set(cacheKey, { at: Date.now(), value })
  return value
}

export function resolveRoute(route, config, catalog, followSessionModel = true) {
  if (route && route.provider && route.model) return { provider: String(route.provider), model: String(route.model) }
  if (followSessionModel && catalog.current) return catalog.current
  if (config?.provider && config?.model) return { provider: String(config.provider), model: String(config.model) }
  for (const g of catalog.groups || []) {
    if (g.models.length > 0) return { provider: g.id, model: g.models[0].id }
  }
  return null
}

/** Stream one short model call and return its text; throws on error/timeout. */
export async function callModel(ctx, { route, system, messages, maxTokens = 1200, timeoutMs = 30000 }) {
  const llm = ctx.get('llm')
  if (!llm || typeof llm.stream !== 'function' || !route?.provider || !route?.model) {
    throw new Error('模型不可用：请选择渠道与模型')
  }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs)
  const parts = []
  let terminalError = null
  try {
    // The Host llm.stream contract expects `content` as ContentBlock[].
    const normalized = messages.map(m => ({
      role: m.role === 'assistant' ? 'assistant' : 'user',
      content: typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content,
      ...(m.role === 'assistant' ? {
        source: { kind: 'model', provider: route.provider, model: route.model },
      } : {}),
    }))
    const stream = llm.stream({
      provider: route.provider,
      model: route.model,
      system,
      messages: normalized,
      maxTokens,
      signal: controller.signal,
    })
    for await (const event of stream) {
      if (event?.type === 'text-delta') {
        const text = typeof event.text === 'string' ? event.text : (typeof event.delta === 'string' ? event.delta : '')
        if (text) parts.push(text)
      } else if (event?.type === 'error') {
        terminalError = event.error?.message || event.failure?.message || '模型返回错误'
      } else if (event?.type === 'finish' && event.reason?.kind === 'error') {
        terminalError = event.reason.failure?.message || '模型返回错误'
      }
    }
  } catch (error) {
    if (controller.signal.aborted) throw new Error('模型调用超时（30 秒）')
    throw error
  } finally {
    clearTimeout(timer)
  }
  if (terminalError) throw new Error(terminalError)
  let text = parts.join('').trim()
  const fence = /^```(?:json|markdown|md)?\s*\n([\s\S]*?)\n```$/i.exec(text)
  if (fence) text = fence[1].trim()
  return text
}

export function parseJsonObject(text) {
  if (!text) return null
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  try {
    const value = JSON.parse(text.slice(start, end + 1))
    return value && typeof value === 'object' ? value : null
  } catch { return null }
}
