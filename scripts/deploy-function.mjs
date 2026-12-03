// Deploys the Refresh button's function (supabase/functions/refresh-prices, with its _shared code) through the
// Supabase Management API, which works where the Supabase CLI doesn't. JWT verification is off: the function
// checks the caller's session itself.
//
// Needs a personal access token (supabase.com/dashboard/account/tokens); delete it when you're done.
// Usage: SUPABASE_ACCESS_TOKEN=... SUPABASE_URL=https://<ref>.supabase.co npm run deploy:function

import { readFile } from 'node:fs/promises'

const NAME = 'refresh-prices'
const FILES = [`${NAME}/index.ts`, '_shared/prices.mjs'] // relative to supabase/functions/

const { SUPABASE_ACCESS_TOKEN, SUPABASE_URL } = process.env
const ref = SUPABASE_URL?.match(/^https:\/\/([a-z0-9]+)\.supabase\.co/)?.[1]
if (!SUPABASE_ACCESS_TOKEN || !ref) {
  console.error('Set SUPABASE_ACCESS_TOKEN and SUPABASE_URL (https://<ref>.supabase.co).')
  process.exit(1)
}

const dir = new URL('../supabase/functions/', import.meta.url)
const form = new FormData()
form.append('metadata', JSON.stringify({ name: NAME, entrypoint_path: FILES[0], verify_jwt: false }))
for (const f of FILES) form.append('file', new Blob([await readFile(new URL(f, dir))]), f)

const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/functions/deploy?slug=${NAME}`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${SUPABASE_ACCESS_TOKEN}` },
  body: form,
})
const body = await res.json().catch(() => ({}))
if (!res.ok) {
  console.error(`Deploy failed: HTTP ${res.status} ${body.message ?? JSON.stringify(body)}`)
  process.exit(1)
}
console.log(`Deployed ${NAME} (version ${body.version}, ${body.status}).`)
