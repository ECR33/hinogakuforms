import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fixtureStore } from '../server/utils/sheetStore'
import { duplicateForm } from '../server/utils/duplicateForm'
import {
  FORM_HEADER,
  OPTIONS_HEADER,
  formRows,
  optionRows,
  metaPairs,
  parseFormRows,
  parseMeta,
  parseOptionRows,
  zipRows,
  type FormItem,
  type OptionItem,
} from '../shared/schema'
import { EVENT_TABS } from '../shared/seed'
import { repeatHeader, submissionHeader } from '../shared/rows'

// submitRun.test.ts と同じ項目定義（submission + 繰り返し枠・選択肢・自由記入）を流用
function mkItem(key: string, type: string, extra: Partial<FormItem> = {}): FormItem {
  return {
    key, label: key, type, required: false, requiredIf: '', visibleIf: '', help: '', placeholder: '',
    group: '', order: null, span: '', control: '', min: null, max: null, pattern: '',
    scope: 'submission', column: key, enabled: true, frameMax: null, ...extra,
  } as FormItem
}

const templateItems: FormItem[] = [
  mkItem('classification', 'select', { label: '分類', required: true }),
  mkItem('mail', 'email', { label: 'メールアドレス', required: true, column: 'メール' }),
  mkItem('tel', 'tel', { label: '連絡先電話' }),
  mkItem('note', 'textarea', { label: 'その他（自由記入）' }),
  mkItem('p_name', 'text', { label: '氏名', required: true, scope: 'repeat', group: '参加者', column: '氏名' }),
  mkItem('p_kana', 'text', { label: 'ふりがな', scope: 'repeat', group: '参加者', column: 'ふりがな' }),
  mkItem('p_class', 'select', { label: '分類', scope: 'repeat', group: '参加者', column: '分類' }),
]

const templateOptions: OptionItem[] = [
  { itemKey: 'classification', order: 1, value: 'personal', label: '個人', note: '', default: false },
  { itemKey: 'classification', order: 2, value: 'corporate', label: '企業', note: '', default: false },
  { itemKey: 'p_class', order: 1, value: 'student', label: '生徒', note: '', default: false },
  { itemKey: 'p_class', order: 2, value: 'parent', label: '保護者', note: '', default: false },
]

/** 元帳簿（open・締切あり・説明・枠の表示条件つき）と空の新帳簿を用意する */
async function freshSetup() {
  process.env.FIXTURES = '1'
  const dir = await mkdtemp(join(tmpdir(), 'hinogaku-dup-'))
  process.env.FIXTURE_DIR = join(dir, 'fixtures.json')
  const store = fixtureStore()
  const srcId = await store.createSpreadsheet('ev-src', EVENT_TABS)
  await store.writeRows(srcId, 'meta', [
    ['key', 'value'],
    ['title', '2025年度 スポーツ大会申込'],
    ['description', '注意事項をお読みの上ご申込ください。'],
    ['status', 'open'],
    ['deadline', '2025-08-01'],
    ['thankyou_text', 'お申し込みを受け付けました。'],
    ['closed_text', '本次の受付はすべて終了しました。'],
    ['max_repeat_rows', '5'],
    ['send_mail', 'true'],
    ['mail_from', ''],
    ['frame_if.参加者', 'classification=personal'],
  ])
  await store.writeRows(srcId, 'form', [[...FORM_HEADER], ...formRows(templateItems)])
  await store.writeRows(srcId, 'options', [[...OPTIONS_HEADER], ...optionRows(templateOptions)])
  const tgtId = await store.createSpreadsheet('ev-tgt', EVENT_TABS)
  return { store, srcId, tgtId, dir }
}

test('duplicateForm: 定義一式を複製し、新フォームは draft・締切クリア', async () => {
  const { store, srcId, tgtId, dir } = await freshSetup()
  try {
    const dup = await duplicateForm(store, srcId, tgtId)
    assert.equal(dup.meta.status, 'draft')
    assert.equal(dup.meta.deadline, '')
    assert.equal(dup.meta.title, '2025年度 スポーツ大会申込')

    // 書き戻し結果を読み直して往復一致を確認（項目・選択肢・meta の残り項目）
    const got = await store.batchGet(tgtId, ['meta', 'form', 'options', 'submission', 'repeats'])
    const meta2 = parseMeta(metaPairs(got.meta))
    const items2 = parseFormRows(zipRows(FORM_HEADER, got.form))
    const options2 = parseOptionRows(zipRows(OPTIONS_HEADER, got.options))
    assert.equal(meta2.title, '2025年度 スポーツ大会申込')
    assert.equal(meta2.status, 'draft')
    assert.equal(meta2.deadline, '')
    assert.equal(meta2.description, '注意事項をお読みの上ご申込ください。')
    assert.equal(meta2.thankyouText, 'お申し込みを受け付けました。')
    assert.equal(meta2.closedText, '本次の受付はすべて終了しました。') // 締切後の案内もそのまま複製される（draft のまま・締切はクリア）
    assert.equal(meta2.sendMail, true)
    assert.equal(meta2.maxRepeatRows, 5)
    assert.equal(meta2.frameIfs['参加者'], 'classification=personal')
    assert.deepEqual(items2, dup.items)
    assert.deepEqual(options2, dup.options)

    // 回答タブは新項目構成のヘッダーのみ（旧フォームの回答データは持ち込まれない）
    assert.equal(got.submission.length, 1)
    assert.deepEqual(got.submission[0], submissionHeader(dup.items))
    assert.equal(got.repeats.length, 1)
    assert.deepEqual(got.repeats[0], repeatHeader(dup.items))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('duplicateForm: title 上書き（新年度の名前に変更）', async () => {
  const { store, srcId, tgtId, dir } = await freshSetup()
  try {
    const dup = await duplicateForm(store, srcId, tgtId, '2026年度 スポーツ大会申込')
    assert.equal(dup.meta.title, '2026年度 スポーツ大会申込')
    const got = await store.batchGet(tgtId, ['meta'])
    const meta2 = parseMeta(metaPairs(got.meta))
    assert.equal(meta2.title, '2026年度 スポーツ大会申込')
    assert.equal(meta2.status, 'draft') // タイトル以外の変更はなし
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('duplicateForm: 元が不正な定義なら拒否（壊れた定義を隣へ広げない）', async () => {
  const { store, srcId, tgtId, dir } = await freshSetup()
  try {
    // form タブの先頭データ行の key を不正（KEY_PATTERN 不一致）に改写して手編集ミスを再現
    const got = await store.batchGet(srcId, ['form'])
    const rows = got.form.map((r, i) => (i === 1 ? ['ABC', ...r.slice(1)] : r))
    await store.writeRows(srcId, 'form', rows)
    await assert.rejects(() => duplicateForm(store, srcId, tgtId), /元フォームの設定が不正です/)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})