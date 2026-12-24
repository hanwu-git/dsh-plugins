/**
 * @local/credit-hud — Host half.
 *
 * Every other channel is a pure browser-side read of another plugin's
 * read-only route. LongCat has no such route: it is a hand-declared
 * `@deepseek-ai/dsh-llm-pi-ai` provider, and the public LongCat API exposes
 * no balance/usage endpoint at all (billing lives only in the longcat.chat
 * web console). This half therefore contributes exactly one read-only route
 * that reports what the running LLM registry actually knows about the
 * `longcat` provider — registered or not, key resolved or not, which models
 * are serviceable — so the panel can show an honest row instead of an
 * invented number.
 *
 * No timers, no configuration, no writes: the route is GET-only, loopback
 * only, and answers from in-memory registry calls.
 */
/** The one provider this bundle reports on; declared in the profile patch. */
export const LONGCAT_PROVIDER = 'longcat'
export const LONGCAT_STATUS_PATH = '/plugins/credit-hud/longcat'

function json(res, status, value) {
  const body = JSON.stringify(value)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

/** Same loopback fence the model center uses; this route carries no secret. */
function isLoopback(req) {
  const host = String(req.headers.host || '')
  const origin = req.headers.origin
  if (!/(^|\.)localhost(:\d+)?$|^127\.0\.0\.1(:\d+)?$/i.test(host)) return false
  if (origin !== undefined && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(String(origin))) return false
  return true
}

/**
 * Report the LongCat provider's live state.
 *
 * `ctx.llm.listModels` is the single source of truth here: the pi-ai adapter
 * answers an empty list when the route's named credential does not resolve
 * (it refuses to serve rather than guess), and the serviceable model list
 * otherwise. Nothing about credit is claimed, because nothing reports it.
 */
export function handler(ctx) {
  return (req, res) => {
    void (async () => {
      if (!isLoopback(req)) return json(res, 403, { error: 'request-not-trusted' })
      if (req.method !== 'GET') return json(res, 405, { error: 'method not allowed' })
      try {
        const llm = ctx.get('llm')
        if (llm === undefined) {
          return json(res, 200, { ok: false, reason: 'no-llm-service', provider: LONGCAT_PROVIDER })
        }
        const providers = llm.listProviders()
        const provider = providers.find(p => p.id === LONGCAT_PROVIDER)
        if (provider === undefined) {
          return json(res, 200, {
            ok: false,
            reason: 'provider-missing',
            provider: LONGCAT_PROVIDER,
            hint: 'llm-pi-ai.providers 未声明 longcat',
          })
        }
        let models = []
        let error = null
        try {
          models = await llm.listModels(LONGCAT_PROVIDER)
        } catch (failure) {
          error = String(failure && failure.message || failure)
        }
        json(res, 200, {
          ok: true,
          provider: provider.id,
          name: provider.name,
          // An empty list is the adapter's own "no usable credential" answer.
          configured: models.length > 0,
          models: models.map(model => ({ id: model.id, name: model.name })),
          ...error === null ? {} : { error },
          checkedAt: Date.now(),
        })
      } catch (error) {
        json(res, 500, { error: String(error && error.message || error) })
      }
    })()
  }
}

export function apply(ctx) {
  // The route only exists where a web listener exists; a composition without
  // one (headless, ACP) simply has no panel to read it.
  ctx.inject(['webServer'], (webCtx) => {
    ctx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: LONGCAT_STATUS_PATH,
      handler: handler(ctx),
    }), 'credit-hud: longcat status route')
  })
}
