import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findAppendedRow } from '../server/utils/sheetsClient'

test('findAppendedRow: 末尾から追記行を探す（完全一致・先頭一致）', () => {
  const rows = [
    ['tenant_slug', 'event_code', 'title'],
    ['hinogaku', 'ev1', 'イベント1'],
    ['hinogaku', 'ev2', 'イベント2'],
  ]
  assert.equal(findAppendedRow(rows, ['hinogaku', 'ev2', 'イベント2']), 3)
  // 末尾行がターゲットと違う場合は、その一つ前の一致行を返す
  const rows2 = [...rows, ['hinogaku', 'ev3', 'イベント3']]
  assert.equal(findAppendedRow(rows2, ['hinogaku', 'ev2', 'イベント2']), 3)
})

test('findAppendedRow: 空白正規化・末尾空セル・読取り列が短い行', () => {
  const rows = [['a', 'b'], ['x', ' y ']]
  assert.equal(findAppendedRow(rows, ['x', 'y']), 2) // 前後空白を無視
  assert.equal(findAppendedRow(rows, ['x', 'y', '']), 2) // 末尾空セルは無視して照合
  assert.equal(findAppendedRow(rows, ['x', 'z']), null) // 一致なし
})

test('findAppendedRow: 空ターゲット・空rows は null', () => {
  assert.equal(findAppendedRow([['a']], ['']), null)
  assert.equal(findAppendedRow([], ['a']), null)
})

test('findAppendedRow: 重複行は末尾側の追記行を返す', () => {
  const rows = [['a', '1'], ['b', '2'], ['a', '1']] // 0行目と同内容の行が末尾に追加された
  assert.equal(findAppendedRow(rows, ['a', '1']), 3)
})