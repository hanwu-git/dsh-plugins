/**
 * Offline tests for the guess-next Host pure modules (options + projection).
 * Run: node tools/guess-next-test.cjs
 */
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const { join } = require('node:path')

const SRC = join(__dirname, '..', 'packages', 'guess-next', 'src', 'host')

let pass = 0
let fail = 0
const failures = []
function test(name, fn) {
  try {
    fn()
    pass++
    console.log('PASS ' + name)
  } catch (error) {
    fail++
    failures.push([name, error])
    console.log('FAIL ' + name + ' : ' + (error && error.message))
  }
}
const eq = (a, b, message) => assert.deepEqual(a, b, message)
const ok = (value, message) => assert.ok(value, message)

async function main() {
  const options = await import(pathToFileURL(join(SRC, 'options.js')).href)
  const projection = await import(pathToFileURL(join(SRC, 'projection.js')).href)

  const {
    TOOL_NAME, PROPOSAL_KEY, MAX_OPTIONS, MAX_OPTION_CHARS, MIN_OPTIONS,
    normalizeOptionText, normalizeProposal, parseOptionsInput, validateProposalArgs,
    presentProposalCall, renderProposalResult, TOOL_PARAMETERS, TOOL_DESCRIPTION, GUIDANCE_TEXT,
  } = options

  const A = { text: '按 v1.0 结构生成 Word 交付版，正文宋体小四、1.5 倍行距，完成后做编号体检。' }
  const B = { text: '先补充「风险与应对」章节，再生成 DOCX 交付版。' }
  const C = { text: '暂不生成文档，保留 Markdown 草稿即可。' }
  const D = { text: '只输出目录清单。' }

  /* ---------------- options ---------------- */

  test('constants match the agreed limits', () => {
    eq(TOOL_NAME, 'propose_next_steps')
    eq(PROPOSAL_KEY, 'guessNextOptions')
    eq(MIN_OPTIONS, 2)
    eq(MAX_OPTIONS, 3)
    eq(MAX_OPTION_CHARS, 2000)
  })

  test('normalizeOptionText trims, collapses whitespace and strips control chars', () => {
    eq(normalizeOptionText('  生成 \n\t DOCX  交付版 \u0000 '), '生成 DOCX 交付版')
    eq(normalizeOptionText(undefined), '')
    eq(normalizeOptionText(123), '')
  })

  test('normalizeProposal preserves priority order', () => {
    eq(normalizeProposal([A, B, C]), [A, B, C])
  })

  test('normalizeProposal caps at 3, keeping the first (most preferred) three', () => {
    eq(normalizeProposal([A, B, C, D]).length, 3)
    eq(normalizeProposal([A, B, C, D]), [A, B, C])
  })

  test('normalizeProposal dedupes and drops blanks/over-long entries', () => {
    eq(normalizeProposal([A, { text: '  按 v1.0 结构生成 Word 交付版，正文宋体小四、1.5 倍行距，完成后做编号体检。' }, { text: '   ' }, B]), [A, B])
    const long = { text: 'x'.repeat(MAX_OPTION_CHARS + 1) }
    eq(normalizeProposal([A, long, B]), [A, B])
  })

  test('normalizeProposal rejects fewer than two usable options', () => {
    eq(normalizeProposal([]), null)
    eq(normalizeProposal([A]), null)
    eq(normalizeProposal([A, A]), null)
    eq(normalizeProposal([A, { text: '' }]), null)
    eq(normalizeProposal(null), null)
  })

  test('parseOptionsInput accepts object, JSON string and bare string items', () => {
    eq(parseOptionsInput({ options: [A, B] }), [A, B])
    eq(parseOptionsInput(JSON.stringify({ options: [A, B, C] })), [A, B, C])
    eq(parseOptionsInput({ options: [A.text, B.text] }), [A, B])
  })

  test('parseOptionsInput rejects malformed input without throwing', () => {
    eq(parseOptionsInput('{not json'), null)
    eq(parseOptionsInput({}), null)
    eq(parseOptionsInput({ options: 'x' }), null)
    eq(parseOptionsInput(null), null)
    eq(parseOptionsInput(42), null)
  })

  test('parseOptionsInput accepts bare array, nested JSON strings and arguments wrapper', () => {
    eq(parseOptionsInput([A, B]), [A, B])
    eq(parseOptionsInput(JSON.stringify([A, B])), [A, B])
    eq(parseOptionsInput(JSON.stringify(JSON.stringify({ options: [A, B] }))), [A, B])
    eq(parseOptionsInput({ options: JSON.stringify([A, B]) }), [A, B])
    eq(parseOptionsInput({ arguments: { options: [A, B] } }), [A, B])
    eq(parseOptionsInput({ arguments: JSON.stringify([A, B]) }), [A, B])
    eq(validateProposalArgs([A, B]), [A, B])
  })

  test('validateProposalArgs returns normalized options', () => {
    eq(validateProposalArgs({ options: [A, B, C, D] }), [A, B, C])
  })

  test('validateProposalArgs throws an instructive error for < 2 valid options', () => {
    assert.throws(() => validateProposalArgs({ options: [A] }), /至少 2 个不同的有效下一步选项/)
    assert.throws(() => validateProposalArgs({ options: [A, A] }), /至少 2 个/)
    assert.throws(() => validateProposalArgs(null), /options 必须是/)
  })

  test('tool schema declares options array with required text', () => {
    eq(TOOL_PARAMETERS.options.type, 'array')
    eq(TOOL_PARAMETERS.options.required, true)
    eq(TOOL_PARAMETERS.options.items.properties.text.required, true)
  })

  test('tool description and guidance encode the product rules', () => {
    ok(TOOL_DESCRIPTION.includes('只在真的存在可选项时才调用'))
    ok(TOOL_DESCRIPTION.includes('不要调用'))
    ok(TOOL_DESCRIPTION.includes('最优先'))
    ok(TOOL_DESCRIPTION.includes('文档归纳之后'))
    ok(GUIDANCE_TEXT.includes('没有真正的选择时不要调用'))
    ok(GUIDANCE_TEXT.includes('完整指令'))
  })

  test('tool description and guidance require options when asking to install a plugin', () => {
    for (const text of [TOOL_DESCRIPTION, GUIDANCE_TEXT]) {
      ok(text.includes('安装'), 'mentions install')
      ok(text.includes('帮我安装'), 'names the concrete install option')
      ok(text.includes('不要只发纯文字询问'), 'forbids plain-text-only install question')
    }
    ok(TOOL_DESCRIPTION.includes('dsh-connect-doubao-plus@1.24.0'), 'gives a realistic install example')
  })

  test('presentProposalCall lists options in priority order', () => {
    const view = presentProposalCall({ options: [A, B] })
    eq(view.card, 'generic')
    eq(view.title, '猜你下一步~ · 记录下一步选项')
    ok(view.content[0].text.indexOf('1. ' + A.text) === 0)
    ok(view.content[0].text.includes('2. ' + B.text))
    eq(presentProposalCall({ options: [A] }), undefined)
  })

  test('renderProposalResult tells the model not to repeat the options', () => {
    ok(renderProposalResult(3).includes('已记录 3 个下一步选项'))
    ok(renderProposalResult(3).includes('不必在正文里重复'))
  })

  /* ---------------- projection ---------------- */

  const { initState, applyEvent, viewState, STATE_VERSION } = projection
  const call = (callId, args, turn = 1) => ({ type: 'tool/call', seq: 10, data: { turn, step: 1, callId, name: TOOL_NAME, arguments: JSON.stringify(args) } })
  const result = (callId, turn = 1, extra = {}) => ({
    type: 'tool/result', seq: 11,
    data: { turn, step: 1, message: { role: 'tool', toolCallId: callId, content: [] }, ...extra },
  })

  test('initState starts empty and STATE_VERSION is 1', () => {
    eq(initState(), { pending: {}, latest: null })
    eq(STATE_VERSION, 1)
  })

  test('unrelated events keep the exact same state reference', () => {
    const state = initState()
    for (const event of [
      null, {}, { type: 'assistant/message', data: {} },
      { type: 'tool/call', seq: 1, data: { name: 'bash', callId: 'x', arguments: '{}', turn: 1 } },
      call('bad', { options: [A] }),
      result('unknown'),
      { type: 'turn/end', seq: 20, data: { turn: 2 } },
    ]) {
      ok(applyEvent(state, event) === state, 'expected same ref for ' + JSON.stringify(event && event.type))
    }
  })

  test('a valid tool/call only creates a pending entry (no button yet)', () => {
    const state = initState()
    const next = applyEvent(state, call('c1', { options: [A, B] }))
    ok(next !== state)
    eq(next.latest, null)
    eq(Object.keys(next.pending), ['c1'])
    eq(next.pending.c1.turn, 1)
    eq(next.pending.c1.options, [A, B])
    eq(viewState(next), null)
  })

  test('a successful result promotes the pending proposal to latest', () => {
    let state = initState()
    state = applyEvent(state, call('c1', { options: [A, B] }))
    state = applyEvent(state, result('c1'))
    eq(state.pending, {})
    eq(state.latest, { turn: 1, seq: 11, options: [A, B] })
    ok(viewState(state) === state.latest, 'view returns the exact latest reference')
  })

  test('failed/errored results never become options', () => {
    let state = initState()
    state = applyEvent(state, call('c1', { options: [A, B] }))
    state = applyEvent(state, result('c1', 1, { error: { name: 'ToolError', code: 'E', reason: 'x' } }))
    eq(state.latest, null)
    eq(state.pending, {})
    state = applyEvent(state, call('c2', { options: [A, B] }))
    state = applyEvent(state, result('c2', 1, { message: { role: 'tool', toolCallId: 'c2', content: [], isError: true } }))
    eq(state.latest, null)
    eq(state.pending, {})
  })

  test('the fallback message.source.callId identifies the result', () => {
    let state = initState()
    state = applyEvent(state, call('c1', { options: [A, B] }))
    state = applyEvent(state, {
      type: 'tool/result', seq: 12,
      data: { turn: 1, step: 1, message: { role: 'tool', source: { kind: 'tool', callId: 'c1' }, content: [] } },
    })
    eq(state.latest, { turn: 1, seq: 12, options: [A, B] })
  })

  test('a later proposal in the same turn replaces latest', () => {
    let state = initState()
    state = applyEvent(state, call('c1', { options: [A, B] }))
    state = applyEvent(state, result('c1'))
    state = applyEvent(state, { ...call('c2', { options: [B, C] }, 1), seq: 20 })
    eq(state.latest.options, [A, B], 'latest unchanged while second call pending')
    state = applyEvent(state, { ...result('c2', 1), seq: 21 })
    eq(state.latest, { turn: 1, seq: 21, options: [B, C] })
  })

  test('turn/end clears that turn pending calls, still-proposed options stay', () => {
    let state = initState()
    state = applyEvent(state, call('c1', { options: [A, B] }))
    state = applyEvent(state, result('c1'))
    state = applyEvent(state, { ...call('c2', { options: [B, C] }, 1), seq: 20 })
    const ended = applyEvent(state, { type: 'turn/end', seq: 30, data: { turn: 1, reason: { kind: 'completed' } } })
    eq(ended.pending, {})
    ok(ended.latest === state.latest, 'latest reference preserved')
  })

  test('state survives a JSON round-trip and view stays stable', () => {
    let state = initState()
    state = applyEvent(state, call('c1', { options: [A, B] }))
    state = applyEvent(state, result('c1'))
    const copy = JSON.parse(JSON.stringify(state))
    eq(copy, state)
    ok(viewState(state) === state.latest)
    ok(viewState(state) === viewState(state))
  })

  console.log(`\n==== guess-next host: ${pass} passed, ${fail} failed ====`)
  if (fail > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
