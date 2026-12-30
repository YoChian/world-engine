import { readFileSync, writeFileSync } from 'node:fs'
import { catchments, runoffStudy } from '../src/analysis/runoff.ts'
const data = catchments(readFileSync(new URL('../validation/data/camels.csv', import.meta.url), 'utf8'))
if (data.rows.length + data.missingQ.length !== 671) throw Error('CAMELS 站数不匹配')
const result = { missingQ: data.missingQ, ...runoffStudy(data.rows) }
writeFileSync(
  new URL('../validation/runoff.json', import.meta.url),
  JSON.stringify(result, null, 2) + '\n',
)
console.log(result.counts, 'omega', result.omega, 'q>p', result.aboveP.length)
console.table(
  [...Object.entries(result.crossValidation), ...Object.entries(result.held)].map(
    ([climate, r], index) => ({
      set: index < 3 ? 'cv' : 'test',
      climate,
      n: r.n,
      constant: r.constant.maeRatio,
      base: r.default.maeRatio,
      fit: r.fitted.maeRatio,
      bias: r.default.biasRatio,
      fitBias: r.fitted.biasRatio,
    }),
  ),
)
