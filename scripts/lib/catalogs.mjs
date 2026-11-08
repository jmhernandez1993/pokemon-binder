// Every card in every binder's catalog (src/data/catalog.json + src/data/sets/*.json), once each.
// Some cards sit in two binders (e.g. 30C 132 Articuno); the Gen 1 entry comes first.

import { readFile, readdir } from 'node:fs/promises'

const root = new URL('../../', import.meta.url)
const read = async (path) => JSON.parse(await readFile(new URL(path, root), 'utf8'))

export async function allCatalogCards() {
  const gen1 = await read('src/data/catalog.json')
  const setFiles = (await readdir(new URL('src/data/sets/', root))).filter((f) => f.endsWith('.json')).sort()
  const sets = await Promise.all(setFiles.map((f) => read(`src/data/sets/${f}`)))
  const byId = new Map()
  for (const c of [...gen1.options, ...sets.flatMap((s) => s.cards)]) if (!byId.has(c.id)) byId.set(c.id, c)
  return [...byId.values()]
}
