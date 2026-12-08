import { createConsola } from 'consola'
import { config } from './config.ts'

export const log = createConsola({
  level: config.verbose ? 4 : 3,
})
