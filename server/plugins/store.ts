import { definePlugin } from 'nitro'
import { db } from '../lib/db/vitehub.ts'
import { setDb } from '../lib/store.ts'

export default definePlugin(() => {
  setDb(db)
})
