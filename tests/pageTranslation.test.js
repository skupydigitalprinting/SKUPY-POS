import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import viteConfig from '../vite.config.js'

// The POS and /#track/ links share index.html. The demos load independently.
// Set the policy in every document before React starts rendering business data.
for (const file of Object.values(viteConfig.build.rollupOptions.input)) {
  test(`${file} opts the entire page out of automatic translation`, async () => {
    const html = await readFile(new URL('../' + file, import.meta.url), 'utf8')
    const root = html.match(/<html\b[^>]*>/i)?.[0] || ''
    assert.match(root, /\blang="id"/)
    assert.match(root, /\btranslate="no"/)
    assert.match(root, /\bclass="[^"]*\bnotranslate\b[^"]*"/)
    const head = html.match(/<head>([\s\S]*?)<\/head>/i)?.[1] || ''
    assert.match(head, /<meta\s+name="google"\s+content="notranslate"\s*\/?>/)
  })
}
