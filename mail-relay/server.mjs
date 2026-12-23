// メール中継サービス（slack2mail VM の追加コンテナ）。design.md §4:
// HMAC検証・差出人許可・ペイロード上限・通/時の上限・同一宛先レート・冪等・直列・QR PNG(cid:qr)。
// SMTP/IMAP 設定は slack2mail と同じ Supabase テーブル(mail_server/mail_account/tenants)から解決する。
import { createServer } from 'node:http'
import { createTransport } from 'nodemailer'
import MailComposer from 'nodemailer/lib/mail-composer/index.js'
import { ImapFlow } from 'imapflow'
import { PAYLOAD_MAX_BYTES, verifySignature, validatePayload, hourQuota, sameToRate, idempotency, htmlFromText } from './lib.mjs'
import { dotQrPng } from './qr-dot-png.mjs'

const PORT = Number(process.env.RELAY_PORT || 8080)
const KEY = process.env.RELAY_KEY || ''
const ALLOWED_FROM = (process.env.RELAY_ALLOWED_FROM || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
const SUPABASE_URL = process.env.NUXT_SUPABASE_PROJECT_URL || ''
const SERVICE_ROLE = process.env.NUXT_SUPABASE_SERVICE_ROLE || ''
const QUOTA = hourQuota(Number(process.env.RELAY_MAX_PER_HOUR || 200), () => Date.now())
const TO_RATE = sameToRate(Number(process.env.RELAY_SAME_TO_MS || 60_000), () => Date.now())
const IDEM = idempotency(24 * 3600_000, () => Date.now())
// Sent 書込み先フォルダ。RELAY_IMAP_FOLDER を明示したときのみそのまま使い、
// 未設定なら \Sent（specialUse）を自動検出する — slack2mail の getSentFolder と同じ運用
const IMAP_FOLDER = process.env.RELAY_IMAP_FOLDER || ''

// 直列化: 1リクエストずつ処理する（SMTP 同時接続上限への配慮 — §10-9）
let queue = Promise.resolve()

async function sbGet(path) {
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    headers: { apikey: SERVICE_ROLE, authorization: `Bearer ${SERVICE_ROLE}`, accept: 'application/json' },
    signal: AbortSignal.timeout(8000),
  })
  if (!res.ok) throw new Error(`supabase ${path} → ${res.status}`)
  return res.json()
}

async function resolveMailConfig(tenant, from) {
  // 実スキーマ準拠（slack2mail の database.types.ts）: tenants の主キーは id ではなく tenant_id
  const tenants = await sbGet(`/rest/v1/tenants?select=tenant_id&slug=eq.${encodeURIComponent(tenant)}`)
  if (!tenants.length) throw new Error(`テナント ${tenant} が見つかりません`)
  const tenantId = tenants[0].tenant_id

  // from はフォームごとの差出人（meta.mail_from）。空 '' ならテナントの既定アカウント（default=true）で送信する
  const accounts = from ? await sbGet(`/rest/v1/mail_account?select=name,email_addr,password&email_addr=eq.${encodeURIComponent(from)}&tenant_id=eq.${tenantId}`) : []
  const defaults = await sbGet(`/rest/v1/mail_account?select=name,email_addr,password&default=eq.true&tenant_id=eq.${tenantId}`)
  const account = accounts[0] ?? defaults[0]
  if (!account?.password) throw new Error(from ? `mail_account が見つかりません: ${from}` : 'テナントに既定アカウント（mail_account default=true）がありません')

  const servers = await sbGet(`/rest/v1/mail_server?select=smtp_server,smtp_port,smtp_secure,imap_server,imap_port,imap_secure&available=eq.true&tenant_id=eq.${tenantId}`)
  if (!servers.length) throw new Error(`mail_server(available) が見つかりません: ${tenant}`)
  const srv = servers[0]

  return {
    smtp: { host: srv.smtp_server, port: srv.smtp_port, secure: srv.smtp_secure, auth: { user: account.email_addr, pass: account.password } },
    imap: { host: srv.imap_server, port: srv.imap_port, secure: srv.imap_secure, auth: { user: account.email_addr, pass: account.password }, logger: false },
    senderName: account.name || '',
    senderAddr: account.email_addr,
  }
}

// QR PNG（cid:qr）: ドットスタイル（完了画面の QrDots と同じ見た目・qr-dot-png.mjs が
// 幾何を直接ラスタライズして PNG 化。依存は既存の qrcode のみ・同期処理）
function qrPng(data) {
  return dotQrPng(data)
}

// Sent フォルダの解決（slack2mail の getSentFolder と同じ）。specialUse=\Sent があればそれを使い、
// なければ 'Sent' を作成（既にあれば無視）。プロバイダによりフォルダ名が違うため固定名にしない
async function getSentFolder(imap) {
  const mailboxes = await imap.list()
  const sent = mailboxes.find((box) => box.specialUse && box.specialUse.toLowerCase() === '\\sent')
  if (sent) return sent.path
  try {
    await imap.mailboxCreate('Sent')
  } catch (err) {
    // 作成失敗は既に存在する場合が多い。無ければ append 側で分かるのでそのまま 'Sent' を返す
    console.warn(`getSentFolder: Sent フォルダ作成失敗（${err.message}）`)
  }
  return 'Sent'
}

async function sendNow(mail) {
  const cfg = await resolveMailConfig(mail.tenant, mail.from)
  const qrAttachment = mail.qr ? [{ filename: 'qr.png', content: qrPng(mail.qr), contentType: 'image/png', cid: 'qr' }] : []
  const composer = new MailComposer({
    from: cfg.senderName ? `"${cfg.senderName}" <${cfg.senderAddr}>` : cfg.senderAddr,
    to: mail.to,
    subject: mail.subject,
    text: mail.body,
    html: mail.html || htmlFromText(mail.body, Boolean(mail.qr)),
    attachments: qrAttachment,
  })
  const raw = await composer.compile().build()

  const transporter = createTransport(cfg.smtp)
  await transporter.sendMail({ envelope: { from: cfg.senderAddr, to: [mail.to] }, raw })

  // IMAP Sent 書込み（slack2mail と同じ運用。失敗は SMTP 成功を壊さない）
  try {
    const imap = new ImapFlow(cfg.imap)
    await imap.connect()
    const folder = IMAP_FOLDER || await getSentFolder(imap)
    await imap.append(folder, raw, ['\\Seen'])
    imap.close()
  } catch (err) {
    console.error(`imap sent write failed: ${err.message}`)
  }

  return { status: 'sent' }
}

const server = createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, quota_used: QUOTA.count() }))
    return
  }
  if (req.method !== 'POST' || req.url !== '/send') {
    res.writeHead(404).end('not found')
    return
  }
  if (!KEY) {
    res.writeHead(500, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ error: 'RELAY_KEY 未設定' }))
    return
  }

  const chunks = []
  let total = 0
  req.on('data', (c) => {
    total += c.length
    if (total > PAYLOAD_MAX_BYTES) {
      res.writeHead(413, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'ペイロード上限超過' }))
      req.destroy()
      return
    }
    chunks.push(c)
  })
  req.on('end', async () => {
    const raw = Buffer.concat(chunks).toString('utf8')
    if (!verifySignature(KEY, req.headers['x-relay-signature'], raw)) {
      res.writeHead(401, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'HMAC 検証失敗' }))
      return
    }
    let payload
    try {
      payload = JSON.parse(raw)
    } catch {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'JSON parse 失敗' }))
      return
    }
    const reasons = validatePayload(payload, ALLOWED_FROM)
    if (reasons.length) {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: 'ペイロード不正', reasons }))
      return
    }
    const cached = IDEM.get(payload.id)
    if (cached) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ...cached, cached: true }))
      return
    }
    if (!QUOTA.take()) {
      res.writeHead(429, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: `通/時上限（${QUOTA.count()}件）` }))
      return
    }
    if (!TO_RATE.ok(payload.to)) {
      res.writeHead(429, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: '同一宛先レート制限' }))
      return
    }

    queue = queue.then(async () => {
      try {
        const result = await sendNow(payload)
        IDEM.set(payload.id, result)
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(result))
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        console.error(`send failed: ${message}`)
        res.writeHead(502, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ error: message }))
      }
    })
  })
  req.on('error', () => {})
})

server.listen(PORT, () => console.log(`mail-relay listening on ${PORT}`))
