/**
 * ドットスタイル QR の幾何（shared/utils/qr-dots.ts・hinotike からの移植）のテスト。
 * 読めることの検証（zxing デコード）は同一幾何の hinotike のテスト Suite にあり、
 * ここでは移植した定数（margin・finder 中心・finder block 除外）を守る。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import QRCode from 'qrcode'
import { buildDotQrGeometry, isFinderZone, type DotQrGeometry } from '../shared/utils/qr-dots.ts'

async function dotGeom(text: string): Promise<DotQrGeometry> {
  // @types/qrcode は modules.get を number 型で宣言する（実体は 0/1）。幾何側は boolean 前提。
  // 転置検証のため行優先データ data も使う（data[row * size + col]）
  const qr = (await QRCode.create(text, { errorCorrectionLevel: 'M' })) as unknown as {
    modules: { size: number; get: (row: number, col: number) => boolean; data: Uint8Array }
  }
  return buildDotQrGeometry(qr, { finderStyle: 'rounded' })
}

// get のセマンティクスに依存しない正方向の dark 判定
function trueDark(qr: { modules: { size: number; data: Uint8Array } }, x: number, y: number): boolean {
  return qr.modules.data[y * qr.modules.size + x] === 1
}

// 転置回帰テストが意味を持つよう、行列が非対称であることを確認する
function assertAsymmetric(qr: { modules: { size: number; data: Uint8Array } }): void {
  const size = qr.modules.size
  let asym = 0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (trueDark(qr, x, y) !== trueDark(qr, y, x)) asym++
    }
  }
  assert.ok(asym > 0, 'QR 行列は非対称であること（転置テストの前提）')
}

const URL_TEXT = 'https://example.com/t/example/f/sample'

test('dim は size + margin*2 で quiet zone を含む', async () => {
  const geom = await dotGeom(URL_TEXT)
  assert.equal(geom.dim, geom.size + 4)
  assert.equal(geom.margin, 2)
})

test('finder の中心は3つの 7x7 block の中心', async () => {
  const geom = await dotGeom(URL_TEXT)
  assert.equal(geom.finders.length, 3)
  assert.deepEqual(geom.finders[0], { cx: 5.5, cy: 5.5, ringR: 3.5, stroke: 1, innerHalf: 1.5, innerRx: 0.8, innerDots: [] })
  assert.equal(geom.finders[1].cx, geom.size + 2 - 3.5)
  assert.equal(geom.finders[1].cy, 5.5)
  assert.equal(geom.finders[2].cx, 5.5)
  assert.equal(geom.finders[2].cy, geom.size + 2 - 3.5)
})

test('ドットは finder block(7x7)の内側に置かない・数も一致する', async () => {
  const geom = await dotGeom(URL_TEXT)
  for (const d of geom.dots) {
    const mx = d.cx - geom.margin - 0.5
    const my = d.cy - geom.margin - 0.5
    const inTop = my <= 6
    const inBottom = my >= geom.size - 7
    const side = mx <= 6 || mx >= geom.size - 7
    // 左上/右上(top 行の左右)と左下(bottom 行の左側)の block を除外していること
    assert.equal((inTop && side) || (inBottom && mx <= 6), false)
  }
  // 暗モジュールの finder 分（3 block の実データ部分）は描画から消えている
  // （get のセマンティクスに依存せず data から数える）
  const qr = await QRCode.create(URL_TEXT, { errorCorrectionLevel: 'M' }) as unknown as {
    modules: { size: number; data: Uint8Array }
  }
  assertAsymmetric(qr)
  let darkOutside = 0
  for (let y = 0; y < qr.modules.size; y++) {
    for (let x = 0; x < qr.modules.size; x++) {
      if (!trueDark(qr, x, y)) continue
      const inTop = y <= 6
      const inBottom = y >= qr.modules.size - 7
      const side = x <= 6 || x >= qr.modules.size - 7
      if ((inTop && side) || (inBottom && x <= 6)) continue
      darkOutside++
    }
  }
  assert.equal(geom.dots.length, darkOutside)
})

test('ドットは QR 行列の正方向（get(row, col) 転置バグの回帰テスト）', async () => {
  const qr = (await QRCode.create(URL_TEXT, { errorCorrectionLevel: 'M' })) as unknown as {
    modules: { size: number; data: Uint8Array }
  }
  assertAsymmetric(qr)
  const geom = await dotGeom(URL_TEXT)
  // 行列の生データから導いた正方向のドット集合と完全一致すること
  const expected: string[] = []
  for (let y = 0; y < qr.modules.size; y++) {
    for (let x = 0; x < qr.modules.size; x++) {
      if (isFinderZone(x, y, qr.modules.size)) continue
      if (!trueDark(qr, x, y)) continue
      expected.push(`${x + geom.margin + 0.5},${y + geom.margin + 0.5}`)
    }
  }
  const actual = geom.dots.map((d) => `${d.cx},${d.cy}`)
  assert.deepEqual(actual.sort(), expected.sort())
  // 転置集合とは別物であること（座標 swapping。margin 分は相殺するので素の値で比較）
  const transposed = geom.dots.map((d) => `${d.cy},${d.cx}`)
  assert.notDeepEqual(actual.sort(), transposed.sort())
})

test('受付 payload（tenant|code|no 形式）でも幾何が作れる', async () => {
  const geom = await dotGeom('example|demo|12')
  assert.ok(geom.dots.length > 0)
  assert.equal(geom.finders.length, 3)
})