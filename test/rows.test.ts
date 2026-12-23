import { test } from 'node:test'
import assert from 'node:assert/strict'
import { submissionHeader, repeatHeader, submissionRowCells, repeatRowCells, buildEcho, echoFromRow, optionLabel } from '../shared/rows.ts'
import type { FormItem, OptionItem } from '../shared/schema.ts'

function mkItem(key: string, type: string, extra: Partial<FormItem> = {}): FormItem {
  return {
    key, label: key, type, required: false, requiredIf: '', visibleIf: '', help: '', placeholder: '',
    group: '', order: null, span: '', control: '', min: null, max: null, pattern: '',
    scope: 'submission', column: key, enabled: true, ...extra,
  } as FormItem
}

const opts: OptionItem[] = [
  { itemKey: 'classification', order: 1, value: '個人', label: '個人', note: '', default: false },
  { itemKey: 'classification', order: 2, value: '企業', label: '企業', note: '', default: false },
  { itemKey: 'year', order: 1, value: '2', label: '2年', note: '', default: false },
  { itemKey: 'gumi', order: 1, value: 'A', label: 'A組', note: '', default: false },
]

test('ヘッダー組み立て', () => {
  const items = [mkItem('name', 'text'), mkItem('sec', 'section'), mkItem('year', 'select', { column: '年' }), mkItem('gumi', 'select', { column: '組' }), mkItem('off', 'text', { enabled: false })]
  assert.deepEqual(submissionHeader(items), ['申込番号', '送信日時', 'メール', '確認メール', '状態', 'name', '年', '組'])
  assert.deepEqual(repeatHeader([mkItem('p', 'text', { scope: 'repeat' })]), ['申込番号', '連番', '有効', 'ブロック', 'p'])
})

test('submissionRowCells: column 名・select 複数項目', () => {
  const items = [mkItem('name', 'text', { column: '氏名' }), mkItem('year', 'select'), mkItem('gumi', 'select')]
  const cells = submissionRowCells({ name: '山田', year: '2', gumi: 'A' }, items)
  assert.deepEqual(cells, { 氏名: '山田', year: '2', gumi: 'A' })
})

test('buildEcho: ラベル復元・非表示スキップ', () => {
  const items = [
    mkItem('classification', 'select'),
    mkItem('company', 'text', { visibleIf: 'classification=企業' }),
    mkItem('year', 'select'),
    mkItem('gumi', 'select'),
    mkItem('tags', 'checkbox'),
  ]
  const echo = buildEcho(items, opts, { classification: '企業', company: 'X', year: '2', gumi: 'A' })
  assert.deepEqual(echo, [
    { label: 'classification', text: '企業' },
    { label: 'company', text: 'X' },
    { label: 'year', text: '2年' },
    { label: 'gumi', text: 'A組' },
  ])
  const echo2 = buildEcho(items, opts, { classification: '個人', company: 'X' })
  assert.equal(echo2.length, 1)
})

test('echoFromRow: 保存済み行から本文再構築（再送用）', () => {
  const header = ['申込番号', '送信日時', 'メール', '確認メール', '状態', '氏名', 'year', 'gumi']
  const items = [mkItem('name', 'text', { column: '氏名' }), mkItem('year', 'select'), mkItem('gumi', 'select')]
  const lines = echoFromRow(header, { 氏名: '山田', year: '2', gumi: 'A' }, items, opts)
  assert.deepEqual(lines, [
    { label: 'name', text: '山田' },
    { label: 'year', text: '2年' },
    { label: 'gumi', text: 'A組' },
  ])
  assert.equal(optionLabel(opts, 'classification', '企業'), '企業')
  assert.equal(optionLabel(opts, 'classification', ''), '')
})

test('echoFromRow: 空値のセルはスキップ（buildEcho と揃える — 非表示枠の項目など保存されない項目は本文に出ない）', () => {
  const items = [
    mkItem('name', 'text', { column: '氏名' }),
    mkItem('company', 'text', { column: '会社名', group: '企業情報' }), // 本体枠の項目 — 枠非表示ならセルは保存されない
  ]
  const lines = echoFromRow(['申込番号', '氏名', '会社名'], { 氏名: '山田', 会社名: '' }, items, opts)
  assert.deepEqual(lines, [{ label: 'name', text: '山田' }])
  const lines2 = echoFromRow(['申込番号', '氏名', '会社名'], { 氏名: '山田' }, items, opts) // セル不在も同様にスキップ
  assert.deepEqual(lines2, [{ label: 'name', text: '山田' }])
})
