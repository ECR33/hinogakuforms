import { test } from 'node:test'
import assert from 'node:assert/strict'
import { FORM_HEADER, OPTIONS_HEADER, metaPairs, parseFormRows, parseMeta, parseOptionRows, validateDefinition, zipRows, type FormItem } from '../shared/schema'
import { submissionHeader, repeatHeader } from '../shared/rows'
import { EVENT_TABS, metaTabRows, seedMeta, seedTabRows } from '../shared/seed'

function mkItem(key: string, type: string, extra: Partial<FormItem> = {}): FormItem {
  return {
    key, label: key, type, required: false, requiredIf: '', visibleIf: '', help: '', placeholder: '',
    group: '', order: null, span: '', control: '', min: null, max: null, pattern: '',
    scope: 'submission', column: key, enabled: true, frameMax: null, ...extra,
  } as FormItem
}

test('seedTabRows: 5タブ・初期行は最小限（ヘッダーだけ。項目やカードのテンプレは書かない）', () => {
  const rows = seedTabRows('テストフォーム')
  assert.deepEqual(Object.keys(rows), EVENT_TABS)
  assert.deepEqual(rows.meta[0], ['key', 'value'])
  assert.deepEqual(rows.form, [[...FORM_HEADER]])
  assert.deepEqual(rows.options, [[...OPTIONS_HEADER]])
  assert.deepEqual(rows.submission, [submissionHeader([])])
  assert.deepEqual(rows.repeats, [repeatHeader([])])
  assert.deepEqual(rows.submission[0], ['申込番号', '送信日時', 'メール', '確認メール', '状態'])
  assert.deepEqual(rows.repeats[0], ['申込番号', '連番', '有効', 'ブロック'])
})

test('seed: 空の初期シートでも meta ⇄ form ⇄ options が validateDefinition を通る', () => {
  const rows = seedTabRows('テストフォーム')
  const meta = parseMeta(metaPairs(rows.meta))
  const items = parseFormRows(zipRows(FORM_HEADER, rows.form))
  const options = parseOptionRows(zipRows(OPTIONS_HEADER, rows.options))
  assert.equal(meta.title, 'テストフォーム')
  assert.equal(meta.status, 'draft')
  assert.deepEqual(items, [])
  assert.deepEqual(options, [])
  assert.deepEqual(validateDefinition(meta, items, options), [])
  assert.equal(seedMeta('x')[0].key, 'title')
  // 新規フォームは締切後の既定文言入りで始まる（seed 時点から編集しなくて済む）
  assert.equal(seedMeta('x').find((m) => m.key === 'closed_text')?.value, '受付は終了しました。ご協力ありがとうございました。')
})

test('form-config 保存経路: オブジェクト→行→parse 正規化と meta 往復', () => {
  // form-config endpoint と同じ変換（送られてきたオブジェクトをシート行経由で正規化）
  const items = [
    mkItem('classification', 'select', { label: '分類', required: true }),
    mkItem('mail', 'email', { label: 'メールアドレス', required: true, column: 'メール' }),
    mkItem('p_company_role', 'text', { label: '企業での役割', required: true, requiredIf: 'classification=corporate', scope: 'repeat', group: '参加者', column: 'company_role' }),
  ]
  const optionRows = [
    ['classification', '1', 'personal', '個人', '', 'false'],
    ['classification', '2', 'corporate', '企業', '', 'false'],
  ]
  const itemRows = items.map((it) => [
    String(it.key), String(it.label), String(it.type), String(it.required ?? ''), String(it.requiredIf ?? ''),
    String(it.visibleIf ?? ''), String(it.help ?? ''), String(it.placeholder ?? ''), String(it.group ?? ''), String(it.order ?? ''), String(it.span ?? ''), String(it.control ?? ''), String(it.min ?? ''), String(it.max ?? ''), String(it.pattern ?? ''), String(it.scope), String(it.column ?? ''), String(it.enabled ?? ''), String(it.frameMax ?? ''),
  ])
  const parsed = parseFormRows(zipRows(FORM_HEADER, [[...FORM_HEADER], ...itemRows]))
  assert.equal(parsed.length, items.length)
  const last = parsed[parsed.length - 1]
  assert.equal(last.scope, 'repeat')
  assert.equal(last.requiredIf, 'classification=corporate')
  assert.equal(last.column, 'company_role')
  assert.equal(last.min, null)
  assert.deepEqual(validateDefinition(parseMeta({ title: 'x', status: 'open' }), parsed, parseOptionRows(zipRows(OPTIONS_HEADER, [[...OPTIONS_HEADER], ...optionRows]))), [])
  assert.deepEqual(submissionHeader(parsed), ['申込番号', '送信日時', 'メール', '確認メール', '状態', 'classification'])
  assert.deepEqual(repeatHeader(parsed), ['申込番号', '連番', '有効', 'ブロック', 'company_role'])

  const meta = parseMeta(Object.fromEntries(metaTabRows({ title: 'T', description: 'd', status: 'open', deadline: '12/31', thankyouText: 'ありがとう', closedText: '締切後の案内', maxRepeatRows: 3 }).slice(1)))
  assert.equal(meta.title, 'T')
  assert.equal(meta.description, 'd')
  assert.equal(meta.maxRepeatRows, 3)
  assert.equal(meta.thankyouText, 'ありがとう')
  assert.equal(meta.closedText, '締切後の案内')
})

test('seed: reception_prefix は作成時に固定される（seedTabRows → parseMeta → metaTabRows で往復）', () => {
  // 作成時: 先頭桁を渡すと meta に刻まれる
  const rows = seedTabRows('テストフォーム', 4)
  const meta = parseMeta(metaPairs(rows.meta))
  assert.equal(meta.receptionPrefix, 4)
  // ビルダー保存経路（metaTabRows）でも維持される（保存で消えない）
  const back = metaTabRows(meta)
  assert.equal(parseMeta(metaPairs(back)).receptionPrefix, 4)
  // 未指定なら空行（parse は null に倒し、従来どおり code 由来にフォールバック）
  const none = seedTabRows('テストフォーム')
  assert.equal(parseMeta(metaPairs(none.meta)).receptionPrefix, null)
})

test('seed: brand_name/brand_icon_url は作成時にスナップショットされ、保存経路でも往復する', () => {
  // 作成時: テナントのブランド名＋アイコンを渡すと meta に刻まれる（公開回答ページのヘッダー表示用）
  const rows = seedTabRows('テストフォーム', null, { name: 'テスト学園', iconUrl: '/favicon.svg' })
  const meta = parseMeta(metaPairs(rows.meta))
  assert.equal(meta.brandName, 'テスト学園')
  assert.equal(meta.brandIconUrl, '/favicon.svg')
  // ビルダー保存経路（metaTabRows）でも維持される（保存で消えない）
  const back = metaTabRows(meta)
  assert.equal(parseMeta(metaPairs(back)).brandName, 'テスト学園')
  assert.equal(parseMeta(metaPairs(back)).brandIconUrl, '/favicon.svg')
  // 未指定なら空（public レイアウトのヘッダーはブランド名が空なら出さない）
  const none = seedTabRows('テストフォーム')
  assert.equal(parseMeta(metaPairs(none.meta)).brandName, '')
  assert.equal(parseMeta(metaPairs(none.meta)).brandIconUrl, '')
  // seedMeta 単体でも brand は末尾の 2 行に刻まれる（旧 seedMeta(title) 呼び出しは空になるだけ）
  assert.equal(seedMeta('x', null, { name: '園', iconUrl: '' }).at(-2)?.key, 'brand_name')
})
