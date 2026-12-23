import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fixtureStore } from '../server/utils/sheetStore'
import { submitRun, confirmMailBody } from '../server/utils/submitRun'
import { formatReceptionCode, receptionCode } from '../shared/reception.ts'
import { DEFAULT_INVITE_TEXT, FORM_HEADER, OPTIONS_HEADER, formRows, optionRows, parseFormRows, parseMeta, parseOptionRows, metaPairs, zipRows, type FormItem, type FormMeta, type OptionItem } from '../shared/schema'
import { seedTabRows } from '../shared/seed'
import { repeatHeader, submissionHeader } from '../shared/rows'

// テスト用の項目定義（新規フォームは空で始めるので、送信テストの項目はここで組み立てる）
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
  mkItem('p_year', 'select', { label: '年', scope: 'repeat', group: '参加者', column: '年' }),
  mkItem('p_gumi', 'select', { label: '組', scope: 'repeat', group: '参加者', column: '組' }),
]

const templateOptions: OptionItem[] = [
  { itemKey: 'classification', order: 1, value: 'personal', label: '個人', note: '', default: false },
  { itemKey: 'classification', order: 2, value: 'corporate', label: '企業', note: '', default: false },
  { itemKey: 'p_class', order: 1, value: 'student', label: '生徒', note: '', default: false },
  { itemKey: 'p_class', order: 2, value: 'parent', label: '保護者', note: '', default: false },
  { itemKey: 'p_class', order: 3, value: 'other', label: 'その他', note: '', default: false },
  { itemKey: 'p_year', order: 1, value: '1', label: '1年', note: '', default: false },
  { itemKey: 'p_year', order: 2, value: '2', label: '2年', note: '', default: false },
  { itemKey: 'p_year', order: 3, value: '3', label: '3年', note: '', default: false },
  { itemKey: 'p_gumi', order: 1, value: 'A', label: 'A組', note: '', default: false },
  { itemKey: 'p_gumi', order: 2, value: 'B', label: 'B組', note: '', default: false },
]

async function freshSheet() {
  process.env.FIXTURES = '1'
  process.env.MAIL_RELAY_URL = ''
  process.env.MAIL_RELAY_KEY = ''
  const dir = await mkdtemp(join(tmpdir(), 'hinogaku-submit-'))
  process.env.FIXTURE_DIR = join(dir, 'fixtures.json')
  const store = fixtureStore()
  const id = await store.createSpreadsheet('ev', ['meta', 'form', 'options', 'submission', 'repeats'])
  const rows = seedTabRows('テスト')
  // このテストのフォームは確認メール有効（宛先欄あり）を想定 → meta.send_mail=true
  rows.meta = rows.meta.map((r) => (r[0] === 'send_mail' ? ['send_mail', 'true'] : r))
  rows.form = [[...FORM_HEADER], ...formRows(templateItems)]
  rows.options = [[...OPTIONS_HEADER], ...optionRows(templateOptions)]
  for (const tab of Object.keys(rows)) await store.writeRows(id, tab, rows[tab])
  const items = parseFormRows(zipRows(FORM_HEADER, rows.form))
  const options = parseOptionRows(zipRows(OPTIONS_HEADER, rows.options))
  const meta = parseMeta(metaPairs(rows.meta))
  return { store, id, items, options, meta, dir }
}

const validPayload = {
  classification: 'personal',
  mail: 'taro@example.com',
  tel: '090-1234-5678',
  note: '',
  repeats: [
    { block: '参加者', p_name: '太郎', p_kana: 'たろう', p_class: 'student', p_year: '1', p_gumi: 'A' },
  ],
}

test('submitRun: 採番・行書き込み・繰り返し行・mail未送信', async () => {
  const { store, id, items, options, meta, dir } = await freshSheet()
  try {
    const r = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items, options, meta, payload: validPayload, existingNo: null, nonce: 'n1' })
    assert.ok(r.ok)
    assert.equal(r.no, 1)
    assert.equal(r.mail, '未送信') // 中継 env 無し
    assert.equal(r.qr_payload, 'devpt|demo|1')

    const tab = await store.readTab(id, 'submission')
    assert.equal(tab.length, 2)
    assert.equal(tab[1][0], '1')
    assert.equal(tab[1][2], 'taro@example.com')
    assert.equal(tab[1][3], '未送信')
    assert.equal(tab[1][5], 'personal')

    const p = await store.readTab(id, 'repeats')
    assert.deepEqual(p[1], ['1', '1', '済', '参加者', '太郎', 'たろう', 'student', '1', 'A'])

    // echo はラベル表示
    assert.ok(r.ok && r.echo.some((l) => l.label === '分類' && l.text === '個人'))
    assert.ok(r.ok && r.repeatEcho[0]?.lines.some((l) => l.label === '年' && l.text === '1年'))
    assert.ok(r.ok && r.repeatEcho[0]?.lines.some((l) => l.label === '組' && l.text === 'A組'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('submitRun: meta.send_mail=false なら中継せず確認メール欄は「不要」（再送の対象外）', async () => {
  const { store, id, items, options, meta, dir } = await freshSheet()
  try {
    const r = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items, options, meta: { ...meta, sendMail: false }, payload: validPayload, existingNo: null, nonce: 'n1' })
    assert.ok(r.ok)
    assert.equal(r.mail, '不要')
    const tab = await store.readTab(id, 'submission')
    assert.equal(tab[1][3], '不要') // 確認メール列
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('submitRun: 再提出は同じ番号行を更新（追記しない）', async () => {
  const { store, id, items, options, meta, dir } = await freshSheet()
  try {
    const r1 = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items, options, meta, payload: validPayload, existingNo: null, nonce: 'n1' })
    assert.ok(r1.ok)
    const r2 = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items, options, meta, payload: { ...validPayload, note: '更新' }, existingNo: r1.no, nonce: 'n2' })
    assert.ok(r2.ok)
    assert.equal(r2.no, 1)

    const tab = await store.readTab(id, 'submission')
    assert.equal(tab.length, 2) // 行数は変わらない
    assert.equal(tab[1][7], '更新')

    // 繰り返し行を1つ減らす: 余ったスロットは空に潰す
    const r3 = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items, options, meta, payload: { ...validPayload, repeats: [] }, existingNo: 1, nonce: 'n3' })
    assert.ok(r3.ok)
    const p = await store.readTab(id, 'repeats')
    assert.equal(p.length, 2)
    assert.deepEqual(p[1], ['', '', '', '', '', '', '', '', ''])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('submitRun: 必須不足・繰り返し行数上限', async () => {
  const { store, id, items, options, meta, dir } = await freshSheet()
  try {
    const bad = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items, options, meta, payload: { repeats: [{ block: '参加者', p_class: 'student' }] }, existingNo: null, nonce: 'n1' })
    assert.ok(!bad.ok)
    assert.ok(bad.issues.some((i) => i.code === 'required' && i.key === 'mail'))
    assert.ok(bad.issues.some((i) => i.code === 'required' && i.key === 'p_name[参加者1]'))

    const over = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items, options, meta: { ...meta, maxRepeatRows: 2 }, payload: { ...validPayload, repeats: [{ block: '参加者', p_name: 'a' }, { block: '参加者', p_name: 'b' }, { block: '参加者', p_name: 'c' }] }, existingNo: null, nonce: 'n2' })
    assert.ok(!over.ok)
    assert.ok(over.issues.some((i) => i.code === 'repeat_rows_max'))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('submitRun: 枠自体の表示条件（meta.frameIfs）で非表示枠の行は検証も保存もしない', async () => {
  const { store, id, meta, dir } = await freshSheet()
  try {
    const items2: FormItem[] = [
      mkItem('kind', 'radio', { label: '個人/団体', required: true }),
      mkItem('k_item', 'text', { label: '物品', scope: 'repeat', group: '物品', required: true, frameMax: 2 }),
      mkItem('g_name', 'text', { label: '保護者名', scope: 'repeat', group: '保護者', required: true }),
    ]
    const opts2: OptionItem[] = [
      { itemKey: 'kind', order: 1, value: '個人', label: '個人', note: '', default: false },
      { itemKey: 'kind', order: 2, value: '団体', label: '団体', note: '', default: false },
    ]
    await store.writeRows(id, 'form', [[...FORM_HEADER], ...formRows(items2)])
    await store.writeRows(id, 'options', [[...OPTIONS_HEADER], ...optionRows(opts2)])
    await store.updateRow(id, 'submission', 1, submissionHeader(items2))
    await store.updateRow(id, 'repeats', 1, repeatHeader(items2))
    const meta2 = { ...meta, frameIfs: { 物品: 'kind=団体' } }

    // 個人なら物品の行は落ちる（必須違反も出ない・echo にも出ない）
    const off = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items: items2, options: opts2, meta: meta2, payload: { kind: '個人', repeats: [{ block: '物品', k_item: 'x' }, { block: '保護者', g_name: '母' }] }, existingNo: null, nonce: 'n1' })
    assert.ok(off.ok)
    assert.deepEqual(off.repeatEcho.map((e) => e.label), ['保護者1'])
    const p1 = await store.readTab(id, 'repeats')
    assert.equal(p1.length, 2) // 1行だけ
    assert.deepEqual(p1[1].slice(3), ['保護者', '', '母'])

    // 団体なら物品の行も書く
    const on = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items: items2, options: opts2, meta: meta2, payload: { kind: '団体', repeats: [{ block: '物品', k_item: '備品' }, { block: '保護者', g_name: '母' }] }, existingNo: null, nonce: 'n2' })
    assert.ok(on.ok)
    assert.deepEqual(on.repeatEcho.map((e) => e.label), ['物品1', '保護者1'])
    const p2 = await store.readTab(id, 'repeats')
    assert.equal(p2.length, 4) // 番号2 の新行が2行増える
    assert.deepEqual(p2[2].slice(3), ['物品', '備品', ''])
    assert.deepEqual(p2[3].slice(3), ['保護者', '', '母'])

    // 団体だが物品が未入力なら必須違反
    const missing = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items: items2, options: opts2, meta: meta2, payload: { kind: '団体', repeats: [{ block: '物品' }] }, existingNo: null, nonce: 'n3' })
    assert.ok(!missing.ok)
    assert.ok(missing.issues.some((i) => i.code === 'required' && i.key.startsWith('k_item[物品')))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

// 確認メールの種類（meta.mail_kind）: invitation（既定）= 招待状（QR 付き受付券）、confirmation = 受付通知（QR なし）
test('submitRun: mail_kind=confirmation（受付通知）— QR を出さず・本文は受付コード＋入力内容のコピー', async () => {
  const { store, id, items, options, meta, dir } = await freshSheet()
  try {
    const cmeta: FormMeta = { ...meta, mailKind: 'confirmation', thankyouText: '申込みを受け付けました。' }
    const r = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items, options, meta: cmeta, payload: validPayload, existingNo: null, nonce: 'c1' })
    assert.ok(r.ok)
    assert.equal(r.qr_payload, '') // 受付通知モードは QR を発行しない（完了画面もメール添付も出さない）

    const body = confirmMailBody(cmeta, 'devpt', 'demo', r.no, r.echo, r.repeatEcho)
    assert.ok(body.includes(`受付コード: ${formatReceptionCode(receptionCode('devpt', 'demo', r.no))}`)) // 受付コード（4桁ずつ区切った8桁・チェックデジット付き）はどちらのモードでも付与
    assert.ok(body.includes('太郎')) // 入力内容のコピー
    assert.ok(!body.includes('QR')) // QR 案内の文面は出さない
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('submitRun: 招待状（既定）— 本文は invite_text が上書き・空なら既定文言にフォールバック', async () => {
  const { store, id, items, options, meta, dir } = await freshSheet()
  try {
    // 運営者が書いた招待状メッセージが本文に入る（固定文面ではない）
    const b1 = confirmMailBody({ ...meta, mailKind: 'invitation', inviteText: '当日は受付にご提示ください。' } as FormMeta, 'devpt', 'demo', 7, [], [])
    assert.ok(b1.includes(`受付コード: ${formatReceptionCode(receptionCode('devpt', 'demo', 7))}`)) // 表示は4桁ずつ区切り
    assert.ok(b1.includes('当日は受付にご提示ください。'))
    assert.ok(!b1.includes(DEFAULT_INVITE_TEXT))
    // invite_text 空なら既定文言
    const b2 = confirmMailBody({ ...meta, mailKind: 'invitation', inviteText: '' } as FormMeta, 'devpt', 'demo', 7, [], [])
    assert.ok(b2.includes(DEFAULT_INVITE_TEXT))
    // seed 由来の meta（inviteText に既定文言）でも QR 付き招待状のまま
    const r = await submitRun(store, { tenant: 'devpt', code: 'demo', spreadsheetId: id, items, options, meta, payload: validPayload, existingNo: null, nonce: 'i1' })
    assert.ok(r.ok)
    assert.equal(r.qr_payload, 'devpt|demo|1')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
