/**
 * Verify the chat-test stream parser and result shape with a stubbed gateway.
 * No network, no credentials. Run: node scripts/verify-chat-test.mjs
 */
const lib = await import(new URL('../lib/index.js', import.meta.url).href)

let failures = 0
function check(name, condition, detail = '') {
  if (!condition) failures++
  console.log(`[${condition ? 'PASS' : 'FAIL'}] ${name}${detail === '' ? '' : ` — ${detail}`}`)
}

// 1. SSE frame parser
check('firstContentDelta picks text', lib.firstContentDelta('data: {"choices":[{"delta":{"content":"OK"}}]}\n\n') === 'OK')
check('firstContentDelta ignores [DONE]', lib.firstContentDelta('data: [DONE]\n\n') === undefined)
check('firstContentDelta ignores empty content', lib.firstContentDelta('data: {"choices":[{"delta":{"content":""}}]}\n\n') === undefined)
check('firstContentDelta skips reasoning-only', lib.firstContentDelta('data: {"choices":[{"delta":{"reasoning_content":"hmm"}}]}\n\n') === undefined)
check('firstContentDelta ignores malformed', lib.firstContentDelta('data: {broken\n\n') === undefined)

// 2. Stubbed successful gateway: two frames, second carries content.
const sse = [
  'data: {"choices":[{"delta":{"reasoning_content":"thinking"}}]}\n\n',
  'data: {"choices":[{"delta":{"content":"OK"}}]}\n\n',
  'data: [DONE]\n\n',
].join('')
let aborted = false
const fetchOk = async () => ({
  ok: true,
  body: new ReadableStream({
    start(controller) {
      const enc = new TextEncoder()
      controller.enqueue(enc.encode(sse))
      controller.close()
    },
  }),
})
const gateway = { baseUrl: () => 'http://127.0.0.1:12345', token: () => 'secret-token' }
const ok = await lib.runChatTest(gateway, 'Hy4-Flash', fetchOk)
check('runChatTest success', ok.ok === true, JSON.stringify(ok))
check('runChatTest reply', ok.reply === 'OK', `reply=${ok.reply}`)
check('runChatTest model', ok.modelId === 'Hy4-Flash')
check('runChatTest first token timed', typeof ok.firstTokenMs === 'number')
check('runChatTest no token leak', !JSON.stringify(ok).includes('secret-token'))

// 3. Stubbed failure
const fetchFail = async () => ({ ok: false, status: 502, text: async () => 'upstream down' })
const bad = await lib.runChatTest(gateway, undefined, fetchFail)
check('runChatTest failure shape', bad.ok === false && /502/.test(bad.error), JSON.stringify(bad))
check('runChatTest defaults to auto', bad.modelId === 'auto')

console.log(`\n${failures === 0 ? 'ALL PASS' : `${failures} FAILURE(S)`}`)
process.exit(failures === 0 ? 0 : 1)
