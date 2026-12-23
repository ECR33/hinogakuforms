import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CATALOG_HEADER, EVENT_CODE_PATTERN, eventsForTenant, findEvent, parseCatalogRows, randomEventCode, TENANT_SLUG_PATTERN } from '../shared/catalog'
import { fixtureStore, initFixtures } from '../server/utils/sheetStore'
import { seedTabRows } from '../shared/seed'
import { appendCatalogRow, renameCatalogRow, removeCatalogRow } from '../server/utils/catalog'

test('parseCatalogRows: ヘッダー.skip・不完全行スキップ・status 正規化', () => {
  const rows = [
    CATALOG_HEADER,
    ['devpt', 'demo', 'デモ', 'open', 'sheet1', '2026-12-15T00:00:00Z', '', ''],
    ['devpt', 'broken', '不完全', 'draft', '', '', '', ''], // spreadsheet_id 空 → skip
    ['devpt', 'weird', '未知status', 'published', 'sheet2', '', '', ''], // 未知 → draft
  ]
  const parsed = parseCatalogRows(rows)
  assert.equal(parsed.length, 2)
  assert.equal(parsed[0].status, 'open')
  assert.equal(parsed[1].status, 'draft')
  assert.equal(findEvent(parsed, 'devpt', 'demo')?.spreadsheet_id, 'sheet1')
  assert.equal(findEvent(parsed, 'other', 'demo'), null)
  assert.equal(eventsForTenant(parsed, 'devpt').length, 2)
})

test('removeCatalogRow: ソフト削除（該当行だけ消す・他の行は残る・行なしならnull）', async () => {
  process.env.FIXTURES = '1'
  const dir = await mkdtemp(join(tmpdir(), 'hinogaku-catalog-del-'))
  process.env.FIXTURE_DIR = join(dir, 'fixtures.json')
  try {
    const store = fixtureStore()
    await initFixtures(seedTabRows) // fixture-catalog を作る（writeRows は既存シート前提）
    await store.writeRows('fixture-catalog', 'events', [
      CATALOG_HEADER,
      ['devpt', 'a', 'フォームA', 'open', 'sheet-a', '', '', ''],
      ['devpt', 'b', 'フォームB', 'draft', 'sheet-b', '', '', ''],
      ['other', 'c', '別テナント', 'open', 'sheet-c', '', '', ''],
    ])
    const removed = await removeCatalogRow(store, 'devpt', 'b')
    assert.equal(removed?.event_code, 'b')
    assert.equal(removed?.spreadsheet_id, 'sheet-b')

    const rows = parseCatalogRows(await store.readTab('fixture-catalog', 'events'))
    assert.deepEqual(rows.map((r) => r.event_code), ['a', 'c'])
    assert.equal(findEvent(rows, 'devpt', 'b'), null)
    assert.equal(eventsForTenant(rows, 'devpt').length, 1)

    assert.equal(await removeCatalogRow(store, 'devpt', 'zz'), null) // 無い行は null（変更なし）
    // tenant+code の一致だけで消す（API は membership.slug を渡す = 自テナントの行のみが対象）
    assert.equal((await removeCatalogRow(store, 'other', 'c'))?.event_code, 'c')
    assert.equal(findEvent(parseCatalogRows(await store.readTab('fixture-catalog', 'events')), 'devpt', 'a')?.event_code, 'a')

    // 削除した code は再利用可能（append で同名行が再加入できる）
    await appendCatalogRow(store, { tenant_slug: 'devpt', event_code: 'b', title: '再作成', status: 'draft', spreadsheet_id: 'sheet-new', created_at: '', updated_at: '', updated_by: 'app' })
    assert.equal(findEvent(parseCatalogRows(await store.readTab('fixture-catalog', 'events')), 'devpt', 'b')?.spreadsheet_id, 'sheet-new')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('EVENT_CODE_PATTERN / TENANT_SLUG_PATTERN', () => {
  assert.ok(EVENT_CODE_PATTERN.test('demo'))
  assert.ok(EVENT_CODE_PATTERN.test('a_b'))
  assert.ok(!EVENT_CODE_PATTERN.test('1x')) // 数字始まり
  assert.ok(!EVENT_CODE_PATTERN.test('a')) // 2文字未満
  assert.ok(!EVENT_CODE_PATTERN.test('Ab'))
  assert.ok(TENANT_SLUG_PATTERN.test('devpt'))
  assert.ok(TENANT_SLUG_PATTERN.test('hinogaku'))
  assert.ok(!TENANT_SLUG_PATTERN.test('-x'))
})

test('renameCatalogRow: event_code 差し替え（spreadsheet_id などはそのまま・旧 code は消える・行なしならnull）', async () => {
  process.env.FIXTURES = '1'
  const dir = await mkdtemp(join(tmpdir(), 'hinogaku-catalog-rename-'))
  process.env.FIXTURE_DIR = join(dir, 'fixtures.json')
  try {
    const store = fixtureStore()
    await initFixtures(seedTabRows)
    await store.writeRows('fixture-catalog', 'events', [
      CATALOG_HEADER,
      ['devpt', 'summer', '夏イベント', 'open', 'sheet-summer', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z', 'a@b.c'],
      ['devpt', 'winter', '冬イベント', 'draft', 'sheet-winter', '', '', ''],
    ])
    const renamed = await renameCatalogRow(store, 'devpt', 'summer', 'k7x2m9p4qzab', 'op@x.y')
    assert.equal(renamed?.event_code, 'k7x2m9p4qzab')
    // spreadsheet_id・title・status・created_at は不変（帳簿スプレッドシートと回答データはそのまま使えます）
    assert.equal(renamed?.spreadsheet_id, 'sheet-summer')
    assert.equal(renamed?.title, '夏イベント')
    assert.equal(renamed?.status, 'open')
    assert.equal(renamed?.created_at, '2026-01-01T00:00:00Z')
    assert.equal(renamed?.updated_by, 'op@x.y')

    const rows = parseCatalogRows(await store.readTab('fixture-catalog', 'events'))
    // 旧 code は引けず、新 code は同じシートを指す
    assert.equal(findEvent(rows, 'devpt', 'summer'), null)
    assert.equal(findEvent(rows, 'devpt', 'k7x2m9p4qzab')?.spreadsheet_id, 'sheet-summer')
    // 他テナント・他の行は影響を受けない
    assert.equal(findEvent(rows, 'devpt', 'winter')?.spreadsheet_id, 'sheet-winter')

    assert.equal(await renameCatalogRow(store, 'devpt', 'summer', 'whatever', 'op@x.y'), null) // 無い行は null（変更なし）
  } finally {
    await rm(dir, { recursive: true, force: true })
    process.env.FIXTURES = ''
    process.env.FIXTURE_DIR = ''
  }
})

test('randomEventCode: 推測しにくい code（書式充足・12文字・判別可能文字のみ・毎回違う）', () => {
  const codes = new Set<string>()
  for (let i = 0; i < 300; i++) {
    const c = randomEventCode()
    assert.match(c, EVENT_CODE_PATTERN) // 先頭英文字・2–32文字（実際は 12）
    assert.equal(c.length, 12)
    // l（1 と混同）・0・1 を含まない判別可能 alphabet のみ
    assert.match(c, /^[a-km-z][a-km-z2-9]{11}$/)
    codes.add(c)
  }
  // 33^12 ≒ 10^18 通り。300 試しても重複はまずない（万一起きても 1 個まで許容）
  assert.ok(codes.size >= 299, `重複が多すぎる: ${codes.size}/300`)
})
