import { defineDatabase } from 'vite-hub/database'

// The tables come from the hand-written SQL in ./default/migrations, so the schema stays empty.
export default defineDatabase({
  dialect: 'postgresql',
  driver: 'node-postgres',
  connection: { url: process.env.DATABASE_URL },
  cloudflare: { hyperdriveId: process.env.HYPERDRIVE_ID },
  schema: {},
})
