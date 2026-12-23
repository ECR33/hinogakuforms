import { test } from 'node:test'
import assert from 'node:assert/strict'
import { verifySignature, hmacHex, validatePayload, hourQuota, sameToRate, idempotency, htmlFromText } from '../lib.mjs'

const KEY = 'k1'

test('HMAC: 正しい署名ならok・改ざんならfalse', () => {
  const body = JSON.stringify({ a: 1 })
  assert.equal(verifySignature(KEY, hmacHex(KEY, body), body), true)
  assert.equal(verifySignature(KEY, hmacHex(KEY, body + 'x'), body), false)
  assert.equal(verifySignature(KEY, 'short', body), false)
  assert.equal(verifySignature(KEY, undefined, body), false)
})

test('validatePayload: 必須項目・from 許可・qr 上限', () => {
  const ok = { to: 'a@b.c', subject: 's', body: 'x', from: 'info@h.example', tenant: 'devpt', id: 'i1' }
  assert.deepEqual(validatePayload(ok, ['info@h.example']), [])
  assert.deepEqual(validatePayload(ok, []), [])
  const bad = { to: 'zz', subject: '', body: '', from: 'other@x', tenant: 'BAD slug', id: '' }
  const reasons = validatePayload(bad, ['info@h.example'])
  assert.ok(reasons.some((r) => r.includes('to')))
  assert.ok(reasons.some((r) => r.includes('from が許可リスト')))
  assert.ok(reasons.some((r) => r.includes('tenant')))
  assert.ok(reasons.some((r) => r.includes('id')))
  assert.ok(validatePayload({ ...ok, qr: 'x'.repeat(513) }, []).some((r) => r.includes('qr')))
})

test('validatePayload: from は任意（フォーム差出人未設定 = 空/省略は既定アカウントで送信）', () => {
  const base = { to: 'a@b.c', subject: 's', body: 'x', tenant: 'devpt', id: 'i1' }
  // 空 '' → OK（許可リストがあっても素通り。中継が default=true のアカウントを解決する）
  assert.deepEqual(validatePayload({ ...base, from: '' }, ['info@h.example']), [])
  // 省略 → OK
  assert.deepEqual(validatePayload({ ...base }, []), [])
  // 非文字列（null）は不正
  assert.ok(validatePayload({ ...base, from: null }, []).some((r) => r.includes('from')))
  // 書式不正は従来どおり
  assert.ok(validatePayload({ ...base, from: 'zz' }, []).some((r) => r.includes('from')))
})

test('hourQuota: 上限超過ならfalse・窓のスライド', () => {
  let now = 0
  const q = hourQuota(3, () => now)
  assert.equal(q.take(), true)
  assert.equal(q.take(), true)
  assert.equal(q.take(), true)
  assert.equal(q.take(), false)
  now += 3600_001
  assert.equal(q.take(), true)
})

test('sameToRate: 同一宛先は間隔未満ならfalse', () => {
  let now = 0
  const r = sameToRate(60_000, () => now)
  assert.equal(r.ok('A@B.c'), true)
  now += 59_000
  assert.equal(r.ok('a@b.c'), false) // 大小文字無視
  now += 2_000
  assert.equal(r.ok('a@b.c'), true)
})

test('idempotency: 同じ id は結果再利用・TTL 切れなら再実行可', () => {
  let now = 0
  const idm = idempotency(1000, () => now)
  idm.set('i1', { status: 'sent' })
  assert.deepEqual(idm.get('i1'), { status: 'sent' })
  now += 1001
  assert.equal(idm.get('i1'), undefined)
})

test('htmlFromText: エスケープ・改行・QR img', () => {
  const html = htmlFromText('a<b> & \n二行', true)
  assert.ok(html.includes('a&lt;b&gt; &amp;'))
  assert.ok(html.includes('<br>'))
  assert.ok(html.includes('cid:qr'))
  assert.ok(!htmlFromText('x', false).includes('cid:qr'))
})
