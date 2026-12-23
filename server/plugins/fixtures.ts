// nitro plugin: dev fixture の初期化（カタログ + devpt demo フォーム）。本番では動かない
import { fixturesEnabled, initFixtures } from '../utils/sheetStore'
import { seedTabRows } from '#shared/seed'

export default defineNitroPlugin(() => {
  if (fixturesEnabled()) void initFixtures(seedTabRows)
})
