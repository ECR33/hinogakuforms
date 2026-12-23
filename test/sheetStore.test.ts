import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { catalogSpreadsheetId, fixturesEnabled, fixtureStore, initFixtures } from '../server/utils/sheetStore'
import { seedTabRows } from '../shared/seed'
import { parseCatalogRows } from '../shared/catalog'

test('FixtureStore: create/append/update/read（FIXTURE_DIR は一時ディレクトリ）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hinogaku-fix-'))
  process.env.FIXTURE_DIR = join(dir, 'fixtures.json')
  process.env.FIXTURES = '1'
  try {
    assert.equal(fixturesEnabled(), true)
    assert.equal(catalogSpreadsheetId(), 'fixture-catalog')

    const store = fixtureStore()
    const id = await store.createSpreadsheet('demo', ['meta', 'form'])
    await store.writeRows(id, 'form', [['key', 'label'], ['a', 'A']])
    assert.deepEqual(await store.readTab(id, 'form'), [['key', 'label'], ['a', 'A']])

    const app = await store.appendRow(id, 'form', ['b', 'B'])
    assert.equal(app.startRow, 3) // ヘッダー込み 1 起点

    await store.updateRow(id, 'form', 2, ['a2', 'A2'])
    assert.deepEqual(await store.readTab(id, 'form'), [['key', 'label'], ['a2', 'A2'], ['b', 'B']])

    const got = await store.batchGet(id, ['meta', 'form'])
    assert.deepEqual(got.meta, [])
    assert.equal(got.form.length, 3)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('FixtureStore: ensureSpreadsheet（手動 ID の登録経路。無ければ作成・在れば不足タブだけ追加）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hinogaku-fix3-'))
  process.env.FIXTURE_DIR = join(dir, 'fixtures.json')
  process.env.FIXTURES = '1'
  try {
    const store = fixtureStore()
    // 存在しない ID → そのまま作られる（本番の「手動作成→ID 貼付け」と同じ経路）
    await store.ensureSpreadsheet('fixture-mine-0001', ['meta', 'form'])
    assert.deepEqual(await store.batchGet('fixture-mine-0001', ['meta', 'form']), { meta: [], form: [] })
    await store.writeRows('fixture-mine-0001', 'meta', [['key', 'value'], ['title', '夏祭り']])
    // 再実行しても既存内容は残る（冪等）。不足タブだけ増える
    await store.ensureSpreadsheet('fixture-mine-0001', ['meta', 'form', 'options', 'submission', 'repeats'])
    const tabs = await store.batchGet('fixture-mine-0001', ['meta', 'form', 'options', 'submission', 'repeats'])
    assert.equal(tabs.meta.length, 2) // 書き込み済みの内容は残る
    assert.equal(tabs.options.length, 0)
    assert.equal(tabs.repeats.length, 0)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('initFixtures: カタログ + devpt demo フォーム（初期行は最小限）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'hinogaku-fix2-'))
  process.env.FIXTURE_DIR = join(dir, 'fixtures.json')
  process.env.FIXTURES = '1'
  try {
    await initFixtures(seedTabRows)
    await initFixtures(seedTabRows) // 2回呼んでも重複しない
    const store = fixtureStore()
    const rows = parseCatalogRows(await store.readTab('fixture-catalog', 'events'))
    assert.equal(rows.length, 1)
    assert.equal(rows[0].tenant_slug, 'devpt')
    assert.equal(rows[0].event_code, 'demo')
    assert.equal(rows[0].status, 'open')
    const tabs = await store.batchGet('fixture-devpt-demo', ['meta', 'form', 'options', 'submission', 'repeats'])
    assert.equal(tabs.form.length, 1) // ヘッダーだけ（項目・カードのテンプレは書かない）
    assert.equal(tabs.options.length, 1)
    assert.deepEqual(tabs.repeats[0], ['申込番号', '連番', '有効', 'ブロック'])
    assert.deepEqual(tabs.submission[0], ['申込番号', '送信日時', 'メール', '確認メール', '状態'])
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})
