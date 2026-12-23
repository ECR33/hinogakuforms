import { test } from 'node:test'
import assert from 'node:assert'
import { orderedItems, compileLayout, spanCols, defaultControl } from '../shared/layout.ts'
import type { FormItem } from '../shared/schema.ts'

function mkItem(key: string, type: string, extra: Partial<FormItem> = {}): FormItem {
  return {
    key, label: key, type, required: false, requiredIf: '', visibleIf: '', help: '', placeholder: '',
    group: '', order: null, span: '', control: '', min: null, max: null, pattern: '',
    scope: 'submission', column: key, enabled: true, frameMax: null, ...extra,
  } as FormItem
}

test('orderedItems: order 数値 → 空はシート行順、enabled=false 除外', () => {
  const items = [mkItem('a', 'text', { order: null }), mkItem('b', 'text', { order: 2 }), mkItem('c', 'text', { order: 1 }), mkItem('d', 'text', { enabled: false })]
  assert.deepEqual(orderedItems(items).map((i) => i.key), ['c', 'b', 'a'])
})

test('compileLayout: section 見出し・繰り返し枠', () => {
  const items = [
    mkItem('sec1', 'section', { label: '基本' }),
    mkItem('name', 'text'),
    mkItem('furigana', 'text', { span: '2' }),
    mkItem('sec2', 'section', { label: '連絡先' }),
    mkItem('email', 'email'),
    mkItem('p_name', 'text', { scope: 'repeat' }),
  ]
  const layout = compileLayout(items, [])
  assert.deepEqual(layout.units.map((u) => [u.kind, u.title]), [['section', '基本'], ['section', '連絡先'], ['repeat', '']])
  assert.deepEqual(layout.units[0].fields.map((f) => f.item.key), ['name', 'furigana'])
  assert.deepEqual(layout.units[2].fields.map((f) => f.item.key), ['p_name'])
})

test('compileLayout: 繰り返し枠は本体の流れの中に配置（初出位置）・同名枠は初出に合流', () => {
  const items = [
    mkItem('a', 'text'),
    mkItem('k1', 'text', { scope: 'repeat', group: '子ども' }),
    mkItem('b', 'text'),
    mkItem('k2', 'text', { scope: 'repeat', group: '子ども' }),
    mkItem('g1', 'text', { scope: 'repeat', group: '保護者' }),
  ]
  const layout = compileLayout(items, [])
  assert.deepEqual(layout.units.map((u) => [u.kind, u.title]), [['section', ''], ['repeat', '子ども'], ['section', ''], ['repeat', '保護者']])
  assert.deepEqual(layout.units[1].fields.map((f) => f.item.key), ['k1', 'k2'])
  assert.deepEqual(layout.units[2].fields.map((f) => f.item.key), ['b'])
})

test('compileLayout: 枠の行数上限 maxRows（frame_max。未設定ならnull・最小が勝つ）', () => {
  const items = [
    mkItem('a', 'text'),
    mkItem('k1', 'text', { scope: 'repeat', group: '物品', frameMax: 3 }),
    mkItem('k2', 'text', { scope: 'repeat', group: '物品', frameMax: 2 }),
    mkItem('g1', 'text', { scope: 'repeat', group: '保護者' }),
  ]
  const layout = compileLayout(items, [])
  const repeat = layout.units.filter((u) => u.kind === 'repeat')
  assert.deepEqual(repeat.map((u) => [u.title, u.maxRows]), [['物品', 2], ['保護者', null]])
})

test('compileLayout: 枠自体の表示条件 visibleIf（frameConds。無指定の枠は空）', () => {
  const items = [
    mkItem('a', 'text'),
    mkItem('k1', 'text', { scope: 'repeat', group: '兄弟' }),
    mkItem('g1', 'text', { scope: 'repeat', group: '保護者' }),
  ]
  const layout = compileLayout(items, [], { 兄弟: 'siblings=1,2' })
  assert.deepEqual(layout.units.filter((u) => u.kind === 'repeat').map((u) => [u.title, u.visibleIf]), [['兄弟', 'siblings=1,2'], ['保護者', '']])
})

test('compileLayout: 入れ子の繰り返し枠（frameParents → repeat unit の parent）', () => {
  const items = [
    mkItem('a', 'text'),
    mkItem('q1', 'text', { group: '企業情報' }), // 本体枠（出し分け枠）
    mkItem('k1', 'text', { scope: 'repeat', group: '物品' }), // 繰り返し枠（企業情報の中）
    mkItem('g1', 'text', { scope: 'repeat', group: '保護者' }), // ルート直下の繰り返し枠
  ]
  const layout = compileLayout(items, [], {}, { 物品: '企業情報' })
  const rep = layout.units.filter((u) => u.kind === 'repeat')
  assert.deepEqual(rep.map((u) => [u.title, u.parent]), [['物品', '企業情報'], ['保護者', '']])
  // frame unit（出し分け枠）と section は parent を持たない
  assert.ok(layout.units.filter((u) => u.kind !== 'repeat').every((u) => u.parent === ''))
})

test('compileLayout: 本体枠（出し分け枠）: submission + group → frame unit（visibleIf=frame_if・maxRows=null）', () => {
  const items = [
    mkItem('a', 'text'),
    mkItem('s1', 'select'),
    mkItem('q1', 'text', { group: '追加情報' }),
    mkItem('q2', 'text', { group: '追加情報' }),
    mkItem('z', 'text', { group: 'その他' }),
    mkItem('b', 'text'),
  ]
  const layout = compileLayout(items, [], { 追加情報: 's1=企業' })
  assert.deepEqual(layout.units.map((u) => [u.kind, u.title]), [['section', ''], ['frame', '追加情報'], ['frame', 'その他'], ['section', '']])
  assert.equal(layout.units[1].visibleIf, 's1=企業')
  assert.equal(layout.units[2].visibleIf, '')
  assert.equal(layout.units[1].maxRows, null) // 本体枠は行数上限を持たない
  assert.deepEqual(layout.units[1].fields.map((f) => f.item.key), ['q1', 'q2'])
})

test('compileLayout: 見出し・説明カード（label=見出し h3 + help=説明、続く入力欄はそのセクションに入る）', () => {
  const items = [
    mkItem('sec1', 'section', { label: '基本情報', help: 'このフォームについて\n・1申込まで\n・受付は 9:00 から' }),
    mkItem('name', 'text'),
    mkItem('email', 'email'),
  ]
  const layout = compileLayout(items, [])
  assert.equal(layout.units.length, 1)
  assert.equal(layout.units[0].title, '基本情報')
  assert.equal(layout.units[0].help, 'このフォームについて\n・1申込まで\n・受付は 9:00 から')
  assert.deepEqual(layout.units[0].fields.map((f) => f.item.key), ['name', 'email'])
})

test('compileLayout: 見出しが空の説明カードは境界を作らず今のセクションに続く', () => {
  const items = [
    mkItem('sec1', 'section', { label: '基本' }),
    mkItem('a', 'text'),
    mkItem('note', 'section', { label: '', help: '備考: 変更可' }),
    mkItem('b', 'text'),
  ]
  const layout = compileLayout(items, [])
  assert.deepEqual(layout.units.map((u) => [u.kind, u.title, u.help]), [['section', '基本', '']])
  assert.deepEqual(layout.units[0].fields.map((f) => f.item.key), ['a', 'note', 'b'])
})

test('spanCols / defaultControl', () => {
  assert.equal(spanCols(''), 6)
  assert.equal(spanCols('1'), 2)
  assert.equal(spanCols('2'), 3)
  assert.equal(spanCols('3'), 6)
  assert.equal(defaultControl(mkItem('s', 'select')), 'dropdown')
  assert.equal(defaultControl(mkItem('cb', 'checkbox')), 'checkboxes')
  assert.equal(defaultControl(mkItem('t', 'text', { control: 'inline' })), 'inline')
  assert.equal(defaultControl(mkItem('x', 'text')), 'input')
})
