<script setup lang="ts">
/**
 * ドットスタイル QR の SVG 描画(qrcode-vue3 の dot style 参考。hinotike の
 * app/components/QrDots.vue からの移植)。
 * 既存の qrcode ライブラリ(qrcode ^1.5.4)の QRCode.create で module 行列を作り、
 * shared/utils/qr-dots.ts の幾何で SVG に描き直すだけ。新しいライブラリは追加しない。
 *
 * finderStyle の既定は 'rounded'(比率 1:1:3:1:1 を保つ形)。外部のカメラ
 * リーダーで読めることを hinotike で実測済み(几何テストも test/ に移植済み)。
 * 生成に失敗した場合は emit('failed') だけで通知し、失敗時の文言(受付コードの
 * 案内など)は利用側ページが持つ。
 * toPngDataUrl は描画中の SVG を canvas で PNG 化して返す(配布用 DL ボタン用)。
 */
import { buildDotQrGeometry, QR_THEME, type DotQrGeometry, type DotQrTheme, type FinderStyle } from '#shared/utils/qr-dots'

const props = withDefaults(
  defineProps<{
    value: string
    ecLevel?: 'L' | 'M' | 'Q' | 'H'
    finderStyle?: FinderStyle
    theme?: DotQrTheme
    /** 表示幅の上限 px(60vw の小さい側を使用)。既定 240 */
    size?: number
  }>(),
  // object の既定値は factory にする(vue-tsc は object 直渡しを props 関数と解釈する)
  { ecLevel: 'M', finderStyle: 'rounded', theme: () => QR_THEME, size: 240 },
)

const emit = defineEmits<{ failed: [] }>()

// qrcode は client 側でのみ使う(SSR で QR を作らないため dynamic import)。
let qrCreate: ((text: string, opts: { errorCorrectionLevel: string }) => unknown) | null = null

const geom = ref<DotQrGeometry | null>(null)
const svgEl = ref<SVGSVGElement | null>(null)

async function render(value: string) {
  if (!value) {
    geom.value = null
    return
  }
  try {
    if (!qrCreate) {
      const mod = await import('qrcode')
      qrCreate = mod.default.create as (text: string, opts: { errorCorrectionLevel: string }) => unknown
    }
    const qr = qrCreate(value, { errorCorrectionLevel: props.ecLevel }) as {
      modules: { size: number; get: (x: number, y: number) => boolean }
    }
    geom.value = buildDotQrGeometry(qr, { finderStyle: props.finderStyle })
  } catch {
    geom.value = null
    emit('failed')
  }
}

watch(() => props.value, (v) => { void render(v) })
onMounted(() => { void render(props.value) })

/** 描画中の SVG を px x px の PNG data URL 化する(ダウンロード用)。
 *  生成前(geom 無し)や canvas 不可は null を返す。呼び側で握りつぶす */
async function toPngDataUrl(px = 480): Promise<string | null> {
  if (!svgEl.value) return null
  const clone = svgEl.value.cloneNode(true) as SVGSVGElement
  clone.setAttribute('width', String(px))
  clone.setAttribute('height', String(px))
  const markup = new XMLSerializer().serializeToString(clone)
  const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }))
  try {
    const img = new Image()
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve()
      img.onerror = () => reject(new Error('SVG の読み込みに失敗'))
      img.src = url
    })
    const canvas = document.createElement('canvas')
    canvas.width = px
    canvas.height = px
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0, px, px)
    return canvas.toDataURL('image/png')
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(url)
  }
}

// 同じ value でも「QR再生成」で作り直せるように expose する。
defineExpose({ render, toPngDataUrl })
</script>

<template>
  <svg
    v-if="geom"
    ref="svgEl"
    class="qr-svg"
    :style="{ width: `min(${props.size}px, 60vw)` }"
    :viewBox="`0 0 ${geom.dim} ${geom.dim}`"
    xmlns="http://www.w3.org/2000/svg"
    role="img"
    :aria-label="`QRコード: ${props.value}`"
  >
    <rect :x="0" :y="0" :width="geom.dim" :height="geom.dim" rx="1" :fill="props.theme.background" />
    <circle v-for="(d, i) in geom.dots" :key="`d${i}`" :cx="d.cx" :cy="d.cy" :r="d.r" :fill="props.theme.dotColor" />
    <template v-for="(f, i) in geom.finders" :key="`f${i}`">
      <!-- rounded: 角丸リング(stroke) + 内部の塗りつぶし正方形 -->
      <template v-if="props.finderStyle === 'rounded'">
        <rect
          :x="f.cx - f.ringR + f.stroke / 2"
          :y="f.cy - f.ringR + f.stroke / 2"
          :width="f.ringR * 2 - f.stroke"
          :height="f.ringR * 2 - f.stroke"
          rx="1.2"
          fill="none"
          :stroke="props.theme.finderColor"
          :stroke-width="f.stroke"
        />
        <rect
          :x="f.cx - f.innerHalf"
          :y="f.cy - f.innerHalf"
          :width="f.innerHalf * 2"
          :height="f.innerHalf * 2"
          :rx="f.innerRx"
          :fill="props.theme.finderColor"
        />
      </template>
      <!-- ring: 太いリング + 内部 3x3 ドット -->
      <template v-else>
        <circle :cx="f.cx" :cy="f.cy" :r="f.ringR" fill="none" :stroke="props.theme.finderColor" :stroke-width="f.stroke" />
        <circle
          v-for="(fd, j) in f.innerDots"
          :key="`f${i}-${j}`"
          :cx="fd.cx"
          :cy="fd.cy"
          r="0.32"
          :fill="props.theme.finderColor"
        />
      </template>
    </template>
  </svg>
</template>

<style scoped>
.qr-svg {
  height: auto;
  display: block;
}
</style>