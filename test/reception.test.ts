// 受付コード（shared/reception.ts）のテスト: 書式・チェックデジット・往復・誤り耐性
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { receptionPrefix, luhnValid, luhnCheckDigit, receptionCode, parseReceptionCode, formatReceptionCode, RECEPTION_SEQ_WIDTH } from '../shared/reception.ts'

test('receptionCode: 8桁・先頭桁は 1–9（Excel で先頭 0 が消えない）', () => {
  const code = receptionCode('devpt', 'demo', 1)
  assert.equal(code.length, 8)
  assert.match(code, /^[1-9]\d{7}$/) // 先頭は必ず 1–9
  assert.equal(code[0], String(receptionPrefix('devpt', 'demo')))
  assert.equal(code.slice(1, 1 + RECEPTION_SEQ_WIDTH), '000001') // 連番 1 はゼロ詰め
})

test('receptionCode: 先頭桁はフォームごとに違う・同一フォームでは安定', () => {
  // tenant+code から決まるので、複数フォームで先頭桁が全部同じになることはない
  const prefixes = new Set<number>()
  for (const code of ['demo', 'event-a', 'event-b', 'kyuusen', 'satsuie']) {
    prefixes.add(receptionPrefix('devpt', code))
  }
  assert.ok(prefixes.size > 1)
  // 同一 tenant/code なら毎回同じ
  assert.equal(receptionPrefix('devpt', 'demo'), receptionPrefix('devpt', 'demo'))
})

test('receptionCode: 生成されたコードは Luhn を満たす・範囲外の連番は空', () => {
  assert.ok(luhnValid(receptionCode('devpt', 'demo', 123)))
  assert.equal(receptionCode('devpt', 'demo', 0), '') // 連番 0 は存在しない
  assert.equal(receptionCode('devpt', 'demo', 10 ** RECEPTION_SEQ_WIDTH), '') // 上限超
  assert.equal(receptionCode('devpt', 'demo', -1), '')
})

test('parseReceptionCode: 往復（連番 → コード → 連番）', () => {
  for (const no of [1, 2, 99, 123, 9999, 999999]) {
    const c = receptionCode('devpt', 'demo', no)
    assert.equal(parseReceptionCode('devpt', 'demo', c), no)
  }
})

test('formatReceptionCode: 4桁ずつハイフン区切り（表示用。8桁以外ならそのまま）', () => {
  const c = receptionCode('devpt', 'demo', 123)
  assert.equal(formatReceptionCode(c), `${c.slice(0, 4)}-${c.slice(4)}`)
  assert.equal(formatReceptionCode(c).length, 9)
  assert.equal(formatReceptionCode(''), '') // 範囲外連番のフォールバックはそのまま
  assert.equal(formatReceptionCode('123'), '123') // 8桁以外はそのまま
})

test('parseReceptionCode: 4桁ハイフン区切り・空白区切りも受理（旧8桁表記も互換）', () => {
  for (const no of [1, 123, 999999]) {
    const c = receptionCode('devpt', 'demo', no)
    const d = formatReceptionCode(c)
    assert.equal(parseReceptionCode('devpt', 'demo', d), no) // 表示書式（3001-2345）
    assert.equal(parseReceptionCode('devpt', 'demo', `${d.slice(0, 4)} ${d.slice(5)}`), no) // 空白区切りも
    assert.equal(parseReceptionCode('devpt', 'demo', c), no) // 旧8桁表記も
  }
})

test('parseReceptionCode: 不正入力（桁数・非数字・Luhn 不一致・別フォームのコード）は null', () => {
  const c = receptionCode('devpt', 'demo', 1)
  assert.equal(parseReceptionCode('devpt', 'demo', ''), null)
  assert.equal(parseReceptionCode('devpt', 'demo', '123'), null) // 短すぎ
  assert.equal(parseReceptionCode('devpt', 'demo', `${c}1`), null) // 9桁
  assert.equal(parseReceptionCode('devpt', 'demo', 'abcdefgh'), null) // 非数字
  // 別フォーム（先頭桁が違う）のコードは弾く
  assert.equal(parseReceptionCode('otherpt', 'demo', c), null)
  // 連番 0 のコード（先頭桁＋000000）は不正
  const zero = `${receptionPrefix('devpt', 'demo')}${'0'.repeat(RECEPTION_SEQ_WIDTH)}${luhnCheckDigit(`${receptionPrefix('devpt', 'demo')}${'0'.repeat(RECEPTION_SEQ_WIDTH)}`)}`
  assert.equal(parseReceptionCode('devpt', 'demo', zero), null)
})

test('誤り耐性: 1桁打ち違い・隣接置換はほぼ全て検出される', () => {
  // 全 8 桁を 1 桁ずつ変えても受理されないこと（Luhn が 1桁違いを必ず検出）
  const c = receptionCode('devpt', 'demo', 456789)
  let allRejected = true
  for (let i = 0; i < c.length; i++) {
    for (const d of '0123456789') {
      const mutated = c.slice(0, i) + d + c.slice(i + 1)
      if (mutated === c) continue
      if (parseReceptionCode('devpt', 'demo', mutated) !== null) allRejected = false
    }
  }
  assert.ok(allRejected, '1桁打ち違いは受理されるはず')
  // 隣接する2桁の置換も検出される（Luhn の性質: 隣接置換は総和が 9 の倍数の差になる）
  let transposedRejected = true
  for (let i = 0; i < c.length - 1; i++) {
    const mutated = c.slice(0, i) + c[i + 1] + c[i] + c.slice(i + 2)
    if (mutated === c) continue
    if (parseReceptionCode('devpt', 'demo', mutated) !== null) transposedRejected = false
  }
  assert.ok(transposedRejected, '隣接置換は受理されるはず')
})
test('prefixOverride: event_code 変更後も固定先頭桁で訂正照合できる（meta.reception_prefix 由来）', () => {
  // 旧 code（summer）で受付コードを生成。先頭桁は 3 に固定したとする（meta.reception_prefix = 3）
  const oldCode = receptionCode('devpt', 'summer', 7, 3)
  assert.equal(oldCode[0], '3')
  assert.ok(luhnValid(oldCode))
  // 新 code（winter）への変更を模す。 winter 由来の先頭桁が 3 とならない code を探す
  let newCode = 'winter'
  while (receptionPrefix('devpt', newCode) === 3) newCode += 'x'
  // 固定桁を渡さないと新 code 由来の先頭桁で照合され、不一致（= 旧コードは使えない）
  assert.equal(parseReceptionCode('devpt', newCode, oldCode), null)
  // 固定先頭桁（3）を渡せば、code 変更後も既存申込の受付コードとして照合できる
  assert.equal(parseReceptionCode('devpt', newCode, oldCode, 3), 7)
  // 固定桁違いは拒否（3 でも新 code 由来の先頭桁でもない桁を選ぶ）
  const wrong = [1, 2, 3, 4, 5, 6, 7, 8, 9].find((p) => p !== 3 && p !== receptionPrefix('devpt', newCode))
  assert.ok(wrong !== undefined)
  assert.equal(parseReceptionCode('devpt', newCode, oldCode, wrong!), null)
  // receptionCode の prefixOverride: 先頭桁が固定値になり、他は従来と同一
  assert.equal(receptionCode('devpt', newCode, 7, 3), oldCode)
  // 表示書式は変わらない
  assert.equal(formatReceptionCode(oldCode), formatReceptionCode(receptionCode('devpt', newCode, 7, 3)))
})
