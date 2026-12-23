import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validateSubmission, parseNumber, resolveOptionValue, toHalfWidth } from '../shared/answers.ts'
import type { FormItem, OptionItem } from '../shared/schema.ts'

function mkItem(key: string, type: string, extra: Partial<FormItem> = {}): FormItem {
  return {
    key, label: key, type, required: false, requiredIf: '', visibleIf: '', help: '', placeholder: '',
    group: '', order: null, span: '', control: '', min: null, max: null, pattern: '',
    scope: 'submission', column: key, enabled: true, frameMax: null, ...extra,
  } as FormItem
}

const clsOpts: OptionItem[] = [
  { itemKey: 'classification', order: 1, value: '個人', label: '個人', note: '', default: false },
  { itemKey: 'classification', order: 2, value: '企業', label: '企業', note: '', default: false },
]

test('よみがな正規化: 全角カナ・半角カナ・濁点', () => {
  const items = [mkItem('furigana', 'text')]
  const r = validateSubmission(items, [], { furigana: 'カナガ' })
  assert.equal(r.values.furigana, 'かなが')
  const r2 = validateSubmission(items, [], { furigana: 'ｱｶ゛ﾀﾞ' })
  assert.equal(r2.values.furigana, 'あがだ')
  const r3 = validateSubmission(items, [], { furigana: 'ﾋﾟ' })
  assert.equal(r3.values.furigana, 'ぴ')
  const r4 = validateSubmission(items, [], { furigana: 'キシャA' })
  assert.equal(r4.values.furigana, 'きしゃA')
  const r5 = validateSubmission(items, [], { furigana: 'ニュウッ' })
  assert.equal(r5.values.furigana, 'にゅうっ')
})

test('数値化: 全角・カンマ・末尾 .0', () => {
  assert.equal(parseNumber('１，０００'), 1000)
  assert.equal(parseNumber('1000.0'), 1000)
  assert.equal(parseNumber('１２３'), 123)
  assert.equal(parseNumber('abc'), null)
  const items = [mkItem('count', 'number', { min: 1, max: 10 })]
  const bad = validateSubmission(items, [], { count: 'x' })
  assert.ok(bad.issues.some((i) => i.code === 'value_number'))
  const over = validateSubmission(items, [], { count: '11' })
  assert.ok(over.issues.some((i) => i.code === 'value_max'))
})

test('選択肢: 見える値(label)で送っても登録値(value)に直す', () => {
  const items = [mkItem('classification', 'select')]
  const r = validateSubmission(items, clsOpts, { classification: '企業' })
  assert.equal(r.values.classification, '企業')
  const items2 = [mkItem('group', 'select')]
  const opts: OptionItem[] = [{ itemKey: 'group', order: 1, value: 'A', label: 'A組', note: '', default: false }]
  assert.equal(resolveOptionValue(opts, 'A組'), 'A')
  assert.equal(resolveOptionValue(opts, 'Z組'), null)
  const bad = validateSubmission(items2, opts, { group: 'Z組' })
  assert.ok(bad.issues.some((i) => i.code === 'value_option'))
})

test('checkbox: label/value 混合・重複除去・選択数上限', () => {
  const items = [mkItem('tags', 'checkbox', { max: 2 })]
  const opts: OptionItem[] = [
    { itemKey: 'tags', order: 1, value: 'a', label: 'A', note: '', default: false },
    { itemKey: 'tags', order: 2, value: 'b', label: 'B', note: '', default: false },
  ]
  const r = validateSubmission(items, opts, { tags: ['A', 'b', 'a'] })
  assert.deepEqual(r.values.tags, ['a', 'b'])
  const over = validateSubmission(items, opts, { tags: ['a', 'b', 'a', 'b'] })
  assert.ok(over.issues.length === 0) // 重複除去後 2件 → max 2 に収まる
})

test('select 2項目: label→value 正規化・不正値・必須', () => {
  const items = [mkItem('year', 'select', { required: true }), mkItem('gumi', 'select', { required: true })]
  const opts: OptionItem[] = [
    { itemKey: 'year', order: 1, value: '1', label: '1年', note: '', default: false },
    { itemKey: 'year', order: 2, value: '2', label: '2年', note: '', default: false },
    { itemKey: 'gumi', order: 1, value: 'A', label: 'A組', note: '', default: false },
  ]
  const r = validateSubmission(items, opts, { year: '2年', gumi: 'A' })
  assert.equal(r.values.year, '2')
  assert.equal(r.values.gumi, 'A')
  const bad = validateSubmission(items, opts, { year: '5年', gumi: 'A' })
  assert.ok(bad.issues.some((i) => i.code === 'value_option'))
  const missing = validateSubmission(items, opts, {})
  assert.ok(missing.issues.some((i) => i.code === 'required'))
})

test('visible_if: 非表示項目の値は捨て、必須も検証しない', () => {
  const items = [
    mkItem('classification', 'select', { required: true }),
    mkItem('company', 'text', { required: true, visibleIf: 'classification=企業' }),
  ]
  const r = validateSubmission(items, clsOpts, { classification: '個人', company: 'x' })
  assert.equal(r.values.company, undefined)
  assert.ok(r.ok)
  const r2 = validateSubmission(items, clsOpts, { classification: '企業' })
  assert.ok(!r2.ok)
  assert.ok(r2.issues.some((i) => i.code === 'required' && i.key === 'company'))
})

test('required_if: 条件成立で必須・不成立で不要', () => {
  const items = [
    mkItem('classification', 'select'),
    mkItem('year', 'select'),
    mkItem('note', 'text', { requiredIf: 'year=2' }),
  ]
  const opts: OptionItem[] = [
    { itemKey: 'classification', order: 1, value: '個人', label: '個人', note: '', default: false },
    { itemKey: 'year', order: 1, value: '1', label: '1年', note: '', default: false },
    { itemKey: 'year', order: 2, value: '2', label: '2年', note: '', default: false },
  ]
  const r = validateSubmission(items, opts, { year: '2' })
  assert.ok(!r.ok)
  assert.ok(r.issues.some((i) => i.code === 'required' && i.key === 'note'))
  const r2 = validateSubmission(items, opts, { year: '1' })
  assert.ok(r2.ok)
})

test('繰り返し項目の条件は本体(root)の値を評価する', () => {
  const items = [
    mkItem('classification', 'select', { required: true }),
    mkItem('p_company_role', 'text', { scope: 'repeat', requiredIf: 'classification=企業' }),
    mkItem('p_name', 'text', { scope: 'repeat', required: true }),
  ]
  const r = validateSubmission(items, clsOpts, {
    classification: '企業',
    repeats: [{ p_name: '山田' }],
  })
  assert.ok(!r.ok)
  assert.ok(r.issues.some((i) => i.code === 'required' && i.key === 'p_company_role[1]'))
  const r2 = validateSubmission(items, clsOpts, { classification: '個人', repeats: [{ p_name: '山田' }] })
  assert.ok(r2.ok)
  assert.deepEqual(r2.repeats[0], { block: '', p_name: '山田' })
})

test('繰り返し行数の上限（meta.maxRepeatRows）', () => {
  const items = [mkItem('p_name', 'text', { scope: 'repeat' })]
  const r = validateSubmission(items, [], { repeats: [{ p_name: 'a' }, { p_name: 'b' }, { p_name: 'c' }] }, { maxRepeatRows: 2 })
  assert.ok(r.issues.some((i) => i.code === 'repeat_rows_max'))
})

test('枠自体の表示条件（meta.frameIfs）: 条件が成立しない枠の行は検証も保存もしない', () => {
  const items = [
    mkItem('kind', 'radio'),
    mkItem('k_item', 'text', { scope: 'repeat', group: '物品', required: true }),
    mkItem('g_name', 'text', { scope: 'repeat', group: '保護者', required: true }),
  ]
  const opts: OptionItem[] = [
    { itemKey: 'kind', order: 1, value: '個人', label: '個人', note: '', default: false },
    { itemKey: 'kind', order: 2, value: '団体', label: '団体', note: '', default: false },
  ]
  const frameIfs = { 物品: 'kind=団体' }
  // 個人なら物品の行は落ちる（必須違反も出ない・保存もされない）
  const off = validateSubmission(items, opts, { kind: '個人', repeats: [{ block: '物品' }, { block: '保護者', g_name: '母' }] }, { maxRepeatRows: null, frameIfs })
  assert.ok(off.ok)
  assert.deepEqual(off.repeats.map((r) => r.block), ['保護者'])
  // 団体なら物品の行は残る（未入力なら必須違反）
  const on = validateSubmission(items, opts, { kind: '団体', repeats: [{ block: '物品' }] }, { maxRepeatRows: null, frameIfs })
  assert.ok(!on.ok)
  assert.ok(on.issues.some((i) => i.code === 'required' && i.key.startsWith('k_item[物品')))
  // 非表示の行は行数上限に数えない
  const over = validateSubmission(items, opts, { kind: '個人', repeats: [{ block: '物品' }, { block: '物品' }] }, { maxRepeatRows: 1, frameIfs })
  assert.ok(!over.issues.some((i) => i.code === 'repeat_rows_max'))
})

test('入れ子の繰り返し枠（meta.frameParents）: 親の出し分け枠の表示/非表示に追従する', () => {
  const items = [
    mkItem('kind', 'radio'),
    mkItem('company', 'text', { group: '企業情報', required: true }),
    mkItem('p_name', 'text', { scope: 'repeat', group: '部署', required: true }), // 企業情報の中の繰り返し枠
    mkItem('g_name', 'text', { scope: 'repeat', group: '保護者', required: true }),
  ]
  const opts: OptionItem[] = [
    { itemKey: 'kind', order: 1, value: '個人', label: '個人', note: '', default: false },
    { itemKey: 'kind', order: 2, value: '企業', label: '企業', note: '', default: false },
  ]
  const frameParents = { 部署: '企業情報' }
  const parentIfs = { 企業情報: 'kind=企業' } // 親枠の表示条件（個人で親が非表示になる状態を作る）
  // 個人 → 企業情報枠は非表示 → 入れ子の部署の行も丸ごと落ちる（必須違反も出ない・保存もされない）
  const off = validateSubmission(items, opts, { kind: '個人', repeats: [{ block: '部署' }, { block: '保護者', g_name: '母' }] }, { maxRepeatRows: null, frameIfs: parentIfs, frameParents })
  assert.ok(off.ok)
  assert.deepEqual(off.repeats.map((r) => r.block), ['保護者'])
  // 企業 → 親枠表示 → 入れ子の部署の行は残り、未入力は必須違反
  const on = validateSubmission(items, opts, { kind: '企業', company: 'x', repeats: [{ block: '部署' }] }, { maxRepeatRows: null, frameIfs: parentIfs, frameParents })
  assert.ok(!on.ok)
  assert.ok(on.issues.some((i) => i.code === 'required' && i.key.startsWith('p_name[部署')))
  // 入れ子枠に自前の frame_if も併用できる → 親の条件と自前の条件の両方成立でのみ表示
  const off2 = validateSubmission(items, opts, { kind: '企業', company: 'x', repeats: [{ block: '部署', p_name: '営業部' }] }, { maxRepeatRows: null, frameIfs: { ...parentIfs, 部署: 'kind=個人' }, frameParents })
  assert.ok(off2.ok)
  assert.deepEqual(off2.repeats.map((r) => r.block), [])
  const on2 = validateSubmission(items, opts, { kind: '企業', company: 'x', repeats: [{ block: '部署', p_name: '営業部' }] }, { maxRepeatRows: null, frameIfs: { ...parentIfs, 部署: 'kind=企業' }, frameParents })
  assert.ok(on2.ok)
  assert.deepEqual(on2.repeats.map((r) => r.block), ['部署'])
})

test('本体枠（出し分け枠）の表示条件: 非表示枠の項目は検証も保存もしない', () => {
  const items = [
    mkItem('kind', 'radio'),
    mkItem('company', 'text', { group: '企業情報', required: true }),
    mkItem('staff', 'number', { group: '企業情報', required: true }),
    mkItem('name', 'text', { required: true }),
  ]
  const opts: OptionItem[] = [
    { itemKey: 'kind', order: 1, value: '個人', label: '個人', note: '', default: false },
    { itemKey: 'kind', order: 2, value: '企業', label: '企業', note: '', default: false },
  ]
  const frameIfs = { 企業情報: 'kind=企業' }
  // 個人 → 企業情報枠は丸ごと非表示（必須違反も出ない・値も保存されない）
  const off = validateSubmission(items, opts, { kind: '個人', company: 'x', staff: '3', name: '山田' }, { maxRepeatRows: null, frameIfs })
  assert.ok(off.ok)
  assert.equal(off.values.company, undefined)
  assert.equal(off.values.staff, undefined)
  // 企業 → 枠は表示され、未入力の項目は必須違反
  const on = validateSubmission(items, opts, { kind: '企業', name: '山田' }, { maxRepeatRows: null, frameIfs })
  assert.ok(!on.ok)
  assert.ok(on.issues.some((i) => i.code === 'required' && i.key === 'company'))
  assert.ok(on.issues.some((i) => i.code === 'required' && i.key === 'staff'))
})

test('枠ごとの行数上限（frame_max。枠単位・他枠は影響しない）', () => {
  const items = [
    mkItem('k_item', 'text', { scope: 'repeat', group: '物品', required: true, frameMax: 2 }),
    mkItem('g_name', 'text', { scope: 'repeat', group: '保護者', required: true }),
  ]
  const ok = validateSubmission(items, [], { repeats: [
    { block: '物品', k_item: 'ペン' }, { block: '物品', k_item: '紙' },
    { block: '保護者', g_name: '母' }, { block: '保護者', g_name: '父' }, { block: '保護者', g_name: '祖' },
  ] })
  assert.ok(ok.ok) // 物品2行 = 上限ちょうど、保護者は上限なし
  const over = validateSubmission(items, [], { repeats: [
    { block: '物品', k_item: 'ペン' }, { block: '物品', k_item: '紙' }, { block: '物品', k_item: '消し' },
  ] })
  assert.ok(over.issues.some((i) => i.code === 'repeat_frame_max' && i.key === 'repeats[物品]'))
  assert.equal(over.repeats.length, 2) // 超過行は書かない
})

test('pattern・テキスト長上限・メール形式', () => {
  const items = [
    mkItem('code', 'text', { pattern: '^[0-9]{4}$' }),
    mkItem('note', 'textarea', { max: 5 }),
    mkItem('mail', 'email'),
  ]
  const r = validateSubmission(items, [], { code: '123', note: '六文字だよん', mail: 'BAD@' })
  assert.ok(r.issues.some((i) => i.code === 'pattern'))
  assert.ok(r.issues.some((i) => i.code === 'value_max'))
  assert.ok(r.issues.some((i) => i.code === 'value_email'))
  const ok = validateSubmission(items, [], { code: '1234', note: 'ok', mail: 'Ａ@example.com'.replace(/Ａ/, 'a') })
  assert.ok(ok.ok)
  assert.equal(toHalfWidth('ＡＢＣ'), 'ABC')
})

test('繰り返しブロック: 複数 group は独立の繰り返し（行の所属・必須・echo ラベル）', async () => {
  const { repeatRowCells, buildRepeatEcho, repeatHeader } = await import('../shared/rows.ts')
  const items = [
    mkItem('kid_name', 'text', { scope: 'repeat', group: '子ども', required: true }),
    mkItem('kid_age', 'number', { scope: 'repeat', group: '子ども' }),
    mkItem('guardian_name', 'text', { scope: 'repeat', group: '保護者', required: true }),
  ]
  const ok = validateSubmission(items, [], { repeats: [
    { block: '子ども', kid_name: '花子', kid_age: '5' },
    { block: '保護者', guardian_name: '母' },
  ] })
  assert.ok(ok.ok)
  assert.deepEqual(ok.repeats[0], { block: '子ども', kid_name: '花子', kid_age: 5 })
  // 子行は保護者の必須を検証しない（ブロック所属のみ）
  const one = validateSubmission(items, [], { repeats: [{ block: '子ども', kid_name: '花子' }] })
  assert.ok(one.ok)
  const missing = validateSubmission(items, [], { repeats: [{ block: '子ども' }] })
  assert.ok(missing.issues.some((i) => i.code === 'required' && i.key === 'kid_name[子ども1]'))
  const unknown = validateSubmission(items, [], { repeats: [{ block: '未知' }] })
  assert.ok(unknown.issues.some((i) => i.code === 'repeat_block_unknown'))

  const cells = repeatRowCells({ block: '子ども', kid_name: '花子', kid_age: 5 }, items)
  assert.equal(cells['ブロック'], '子ども')
  assert.equal(cells['guardian_name'], undefined) // 他ブロックの列は書かない
  assert.deepEqual(repeatHeader(items), ['申込番号', '連番', '有効', 'ブロック', 'kid_name', 'kid_age', 'guardian_name'])

  const echo = buildRepeatEcho(items, [], ok.repeats, {})
  assert.deepEqual(echo.map((e) => e.label), ['子ども1', '保護者1'])
  assert.deepEqual(echo[0].lines.map((l) => l.text), ['花子', '5'])
})
