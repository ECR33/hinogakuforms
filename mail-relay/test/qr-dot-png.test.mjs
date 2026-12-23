// qr-dot-png.mjs のテスト: PNG 構造・ピクセル（幾何との対応）・既存 qrcode との一致
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { inflateSync } from 'node:zlib'
import qrcode from 'qrcode'
import { buildDotQrGeometry, dotQrPixels, dotQrPng } from '../qr-dot-png.mjs'

const PAYLOAD = 'example|demo|123'
const BG = [0xff, 0xff, 0xff]
const DOT = [0x0f, 0x17, 0x2a] // navy 単色（HybridBinarizer 対策・qr-dot-png.mjs 冒頭参照）
const FINDER = [0x0f, 0x17, 0x2a]

// BitMatrix.get(row, col) のセマンティクスに依存せず検証するための
// 行優先データ（data[row * size + col]）取り出し
function trueDark(qr, x, y) {
  return qr.modules.data[y * qr.modules.size + x] === 1
}

// 転置検知が意味を持つよう、テスト用 payload の行列が非対称であることを確認する
function assertAsymmetric(qr) {
  const size = qr.modules.size
  let asym = 0
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (trueDark(qr, x, y) !== trueDark(qr, y, x)) asym++
    }
  }
  assert.ok(asym > 0, 'payload の QR 行列は非対称であること（転置テストの前提）')
}

function pixelAt(px, rgb, x, y) {
  const o = (y * px + x) * 3
  return [rgb[o], rgb[o + 1], rgb[o + 2]]
}

test('buildDotQrGeometry: dim は size+margin*2（既定 margin 4・finder 3 個）', () => {
  const qr = qrcode.create(PAYLOAD, { errorCorrectionLevel: 'M' })
  const geom = buildDotQrGeometry(PAYLOAD)
  assert.equal(geom.size, qr.modules.size)
  assert.equal(geom.dim, qr.modules.size + 8)
  assert.equal(geom.finders.length, 3)
  // finder 中心（margin=4: 左上 7.5,7.5 / 右上 dim-7.5 / 左下 dim-7.5）
  assert.equal(geom.finders[0].cx, 7.5)
  assert.equal(geom.finders[0].cy, 7.5)
  assert.equal(geom.finders[1].cx, geom.dim - 7.5)
  assert.equal(geom.finders[2].cy, geom.dim - 7.5)
  // ドット数は finder block 外の dark module と一致（get のセマンティクスに依存せず data から）
  assertAsymmetric(qr)
  let darkOutside = 0
  for (let y = 0; y < geom.size; y++) {
    for (let x = 0; x < geom.size; x++) {
      const topRow = y <= 6, bottomRow = y >= geom.size - 7
      const leftCol = x <= 6, rightCol = x >= geom.size - 7
      const inFinder = (topRow && leftCol) || (topRow && rightCol) || (bottomRow && leftCol)
      if (!inFinder && trueDark(qr, x, y)) darkOutside++
    }
  }
  assert.equal(geom.dots.length, darkOutside)
  assert.ok(darkOutside > 0)
})

test('darkSet は転置ではなく正方向（qrcode の get(row, col) 回帰テスト）', () => {
  const qr = qrcode.create(PAYLOAD, { errorCorrectionLevel: 'M' })
  assertAsymmetric(qr)
  const geom = buildDotQrGeometry(PAYLOAD)
  // 行列の生データから導いた正方向の集合と完全一致すること
  const expected = new Set()
  for (let y = 0; y < geom.size; y++) {
    for (let x = 0; x < geom.size; x++) {
      const topRow = y <= 6, bottomRow = y >= geom.size - 7
      const leftCol = x <= 6, rightCol = x >= geom.size - 7
      const inFinder = (topRow && leftCol) || (topRow && rightCol) || (bottomRow && leftCol)
      if (!inFinder && trueDark(qr, x, y)) expected.add(`${x},${y}`)
    }
  }
  assert.deepEqual([...geom.darkSet].sort(), [...expected].sort())
  // 転置集合とは別物であることを確認（非対称行列なので自明でない）
  const transposed = new Set()
  for (const key of geom.darkSet) {
    const [x, y] = key.split(',').map(Number)
    transposed.add(`${y},${x}`)
  }
  assert.notDeepEqual([...geom.darkSet].sort(), [...transposed].sort())
})

test('dotQrPixels: 中心画素が QR 行列と対応する（暗=navy / 明=白 / finder 中心=navy）', () => {
  const px = 480
  const { rgb } = dotQrPixels(PAYLOAD, { px })
  const geom = buildDotQrGeometry(PAYLOAD)
  // 行列の各 module 中心の画素色を確認（finder block 外・margin 内側のみ）
  let checked = 0
  for (let y = 0; y < geom.size; y++) {
    for (let x = 0; x < geom.size; x++) {
      const topRow = y <= 6, bottomRow = y >= geom.size - 7
      const leftCol = x <= 6, rightCol = x >= geom.size - 7
      if ((topRow && leftCol) || (topRow && rightCol) || (bottomRow && leftCol)) continue
      const scale = geom.dim / px // 1 pixel あたりの module 幅
      const uPix = Math.floor((x + 0.5 + geom.margin) / scale) // module 単位 → 画素 index
      const vPix = Math.floor((y + 0.5 + geom.margin) / scale)
      const [r, g, b] = pixelAt(px, rgb, uPix, vPix)
      const expected = geom.darkSet.has(`${x},${y}`) ? DOT : BG
      assert.deepEqual([r, g, b], expected, `module (${x},${y}) の中心画素`)
      checked++
    }
  }
  assert.ok(checked > 50, `検証した module 数: ${checked}`)
  // quiet zone（margin）は白（画素 2,2 は margin 4 module の内側）
  assert.deepEqual(pixelAt(px, rgb, 2, 2), BG)
  // finder 中心（左上・module 7.5）は navy（内部正方形）
  const f = Math.floor(7.5 / (geom.dim / px))
  assert.deepEqual(pixelAt(px, rgb, f, f), FINDER)
})

test('dotQrPng: 有効な PNG（署名・IHDR 寸法・IDAT を inflate できる・寸法と一致）', () => {
  const px = 480
  const png = dotQrPng(PAYLOAD)
  // 署名
  assert.deepEqual([...png.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  // チャンクを順に辿る（IHDR → IDAT → IEND）
  let off = 8
  const chunks = []
  while (off < png.length) {
    const len = png.readUInt32BE(off)
    const type = png.toString('ascii', off + 4, off + 8)
    chunks.push({ type, data: png.subarray(off + 8, off + 8 + len) })
    off += 12 + len
  }
  assert.equal(chunks[0].type, 'IHDR')
  assert.equal(chunks[0].data.readUInt32BE(0), px) // width
  assert.equal(chunks[0].data.readUInt32BE(4), px) // height
  assert.equal(chunks[0].data[8], 8) // bit depth
  assert.equal(chunks[0].data[9], 2) // color type: RGB
  const idat = chunks.find((c) => c.type === 'IDAT')
  assert.ok(idat, 'IDAT チャンクがある')
  const raw = inflateSync(idat.data)
  assert.equal(raw.length, px * (1 + px * 3)) // フィルタ 1 バイト + RGB
  assert.equal(chunks[chunks.length - 1].type, 'IEND')
})