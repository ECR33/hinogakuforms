// ドットスタイル QR の PNG 生成（受付メール添付用・hinotike の shared/utils/qr-dots.ts
// 幾何を移植）。角丸 finder・丸ドット（直径 0.68 module）の geometry は QrDots と同一。
//
// 配色は完了画面（sky ドット）ではなく navy 単色。実測で sky(#38bdf8, 輝度156) の
// ドットは小さい QR（v1〜v2・メール添付の payload サイズ帯）だと zxing の既定
// HybridBinarizer が読めず（ChecksumException）、navy(#0f172a, 輝度23) なら全バージョン
// で GlobalHistogram/Hybrid ともにデコード OK のため。受付はスマホカメラ実機ではなく
// 添付 PNG を直接読む場面が多いため、検証できるリーダで確実な方を選んだ。
// （なお jsQR 系リーダはドット間隔 geometry を構造的に読めない点も既知。
// スマホカメラのネイティブリーダは別物なので完了画面の sky 表記は維持してよい）
// 依存は既存の qrcode のみ（行列データ）。SVG→PNG ライブラリは使わず、幾何から
// 4x4 オーバーサンプリングでラスタライズし、node:zlib で PNG をエンコードする。
import { deflateSync } from 'node:zlib'
import qrcode from 'qrcode'

// 配色（finder と同じ navy 単色。背景は白）
const BG = [0xff, 0xff, 0xff]
const DOT = [0x0f, 0x17, 0x2a]
const FINDER = [0x0f, 0x17, 0x2a]

// 1 module 単位系でのドット半径（直径 0.68 module。QrDots と同一）
const DOT_R = 0.34

// 角丸矩形（中心 ±half・角丸 rx）の包含判定。finder のリング/内部正方形の描き分けに使う
function roundedRectContains(u, v, cx, cy, half, rx) {
  const dx = Math.abs(u - cx)
  const dy = Math.abs(v - cy)
  if (dx > half || dy > half) return false
  if (dx <= half - rx || dy <= half - rx) return true
  const ex = dx - (half - rx)
  const ey = dy - (half - rx)
  return ex * ex + ey * ey <= rx * rx
}

/**
 * テキストから幾何を作る（qr-dots.ts の buildDotQrGeometry・rounded スタイルのみ移植。
 * メール添付には rounded 以外の用途が無い）。
 * margin の既定は 4: 従来の qrcode.toDataURL({ margin: 4 }) と同じ quiet zone を確保する
 * （QR 仕様の推奨。ドット幾何は margin=2 でも実測で読めるが、メールでは 4 が安全）。
 */
export function buildDotQrGeometry(text, { margin = 4, ecLevel = 'M' } = {}) {
  const qr = qrcode.create(text, { errorCorrectionLevel: ecLevel })
  const size = qr.modules.size
  const dim = size + margin * 2

  const darkSet = new Set()
  const dots = []
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // finder block（3つの 7x7）のドットは描画しない（QrDots と同じ除外）
      const topRow = y <= 6
      const bottomRow = y >= size - 7
      const leftCol = x <= 6
      const rightCol = x >= size - 7
      const inFinder = (topRow && leftCol) || (topRow && rightCol) || (bottomRow && leftCol)
      if (inFinder) continue
      // qrcode の BitMatrix.get(row, col) なので、行列の (x=列, y=行) は get(y, x)。
      // （get(x, y) だと転置行列になり、一部のリーダで読めなくなる。実測で確認済み）
      if (!qr.modules.get(y, x)) continue
      darkSet.add(`${x},${y}`)
      dots.push({ cx: x + margin + 0.5, cy: y + margin + 0.5 })
    }
  }

  const finders = [
    { cx: 3.5 + margin, cy: 3.5 + margin },
    { cx: size - 3.5 + margin, cy: 3.5 + margin },
    { cx: 3.5 + margin, cy: size - 3.5 + margin },
  ]

  return { size, dim, margin, darkSet, dots, finders }
}

/** 幾何から px x px の RGB ピクセル配列を作る（4x4 オーバーサンプリング・端はアンチエイリアス） */
export function dotQrPixels(text, { px = 480, margin = 4, ecLevel = 'M' } = {}) {
  const geom = buildDotQrGeometry(text, { margin, ecLevel })
  const ss = 4
  const scale = geom.dim / px
  const rgb = new Uint8Array(px * px * 3)

  // サンプル 1 点（module 単位座標 u,v）の色情報
  function sampleColor(u, v) {
    // finder（rounded: 外リング half3.5/rx1.2 − 内半辺2.5/rx1 の抜き ＋ 内部正方形 half1.5/rx0.8）
    for (const f of geom.finders) {
      if (Math.abs(u - f.cx) > 4 || Math.abs(v - f.cy) > 4) continue
      const band = roundedRectContains(u, v, f.cx, f.cy, 3.5, 1.2) && !roundedRectContains(u, v, f.cx, f.cy, 2.5, 1)
      const inner = roundedRectContains(u, v, f.cx, f.cy, 1.5, 0.8)
      if (band || inner) return FINDER
    }
    // データドット（module 中心の円）
    const mx = Math.floor(u - geom.margin)
    const my = Math.floor(v - geom.margin)
    if (mx >= 0 && my >= 0 && mx < geom.size && my < geom.size && geom.darkSet.has(`${mx},${my}`)) {
      const dx = u - (mx + geom.margin + 0.5)
      const dy = v - (my + geom.margin + 0.5)
      if (dx * dx + dy * dy <= DOT_R * DOT_R) return DOT
    }
    return BG
  }

  for (let py = 0; py < px; py++) {
    for (let pxx = 0; pxx < px; pxx++) {
      let r = 0, g = 0, b = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (pxx + (sx + 0.5) / ss) * scale
          const v = (py + (sy + 0.5) / ss) * scale
          const [cr, cg, cb] = sampleColor(u, v)
          r += cr; g += cg; b += cb
        }
      }
      const n = ss * ss
      const o = (py * px + pxx) * 3
      rgb[o] = Math.round(r / n)
      rgb[o + 1] = Math.round(g / n)
      rgb[o + 2] = Math.round(b / n)
    }
  }
  return { px, rgb }
}

// --- 最小 PNG エンコーダ（RGB 8bit・非インターlace・フィルタ 0） ---

let crcTable = null
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Int32Array(256)
    for (let n = 0; n < 256; n++) {
      let c = n
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
      crcTable[n] = c
    }
  }
  let c = -1
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ -1) >>> 0
}

function pngChunk(type, data) {
  const out = Buffer.alloc(4 + 4 + data.length + 4)
  out.writeUInt32BE(data.length, 0)
  out.write(type, 4, 'ascii')
  data.copy(out, 8)
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length)
  return out
}

function pngEncodeRGB(px, rgb) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(px, 0)
  ihdr.writeUInt32BE(px, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // color type: RGB
  // 10-12: compression/filter/interlace = 0
  const raw = Buffer.alloc(px * (1 + px * 3))
  for (let y = 0; y < px; y++) {
    raw[y * (1 + px * 3)] = 0 // フィルタ型 0（None）
    Buffer.from(rgb.subarray(y * px * 3, (y + 1) * px * 3)).copy(raw, y * (1 + px * 3) + 1)
  }
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))])
}

/** 受付 QR の PNG Buffer を返す（既定 480px・静量帯 margin=4・navy 単色） */
export function dotQrPng(text, opts = {}) {
  const { px, rgb } = dotQrPixels(text, opts)
  return pngEncodeRGB(px, rgb)
}