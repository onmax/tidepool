import { createConsola } from 'consola'
import { config } from './config.ts'

export const log = createConsola()

// VERBOSE is read on each call, as every other setting is, so a Worker uses the value of
// its own deploy and a test can turn it on.
Object.defineProperty(log, 'level', { get: () => config.verbose ? 4 : 3 })
