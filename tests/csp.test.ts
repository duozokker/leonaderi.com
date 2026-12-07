import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { compare, findPolicy, htmlFiles, inlineScriptHashes, pageHashes, policyHashes, sha256, withHashes } from '../tools/csp.ts'

const root = resolve(import.meta.dirname, '..')
const config = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8'))

describe('the script hashes of the policy', () => {
  it('hashes the exact text of an inline script, and only of those a browser runs', () => {
    const html = [
      '<script type="application/ld+json">{"a":1}</script>',
      '<script src="/x.js"></script>',
      '<script type="module" src="/src/main.ts"></script>',
      '<script>var a = 1</script>',
      '<script type="module">import "/x.js"</script>',
    ].join('\n')
    expect(inlineScriptHashes(html)).toEqual([sha256('var a = 1'), sha256('import "/x.js"')])
    // a space is a different script
    expect(sha256('var a = 1 ')).not.toBe(sha256('var a = 1'))
    // known value: sha256 of the empty string
    expect(sha256('')).toBe("'sha256-47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU='")
  })

  it('tells what is missing and what is stale', () => {
    expect(compare(['a', 'b'], ['b', 'c'])).toEqual({ missing: ['a'], stale: ['c'] })
  })

  it('rewrites only the hashes of script-src', () => {
    const value = "default-src 'none'; script-src 'self' 'sha256-OLD='; style-src 'self' 'unsafe-inline'"
    expect(withHashes(value, ["'sha256-NEW='"])).toBe("default-src 'none'; script-src 'self' 'sha256-NEW='; style-src 'self' 'unsafe-inline'")
  })

  // The browser blocks an inline script whose hash the policy does not list, and the page loses its first paint
  // or its switches. After editing an inline script run `node tools/csp.ts --write` and commit vercel.json.
  it('lists exactly the hashes of the inline scripts in the pages (run: node tools/csp.ts --write)', () => {
    const files = ['index.html', '404.html', 'impressum/index.html'].map((f) => resolve(root, f))
    expect(compare(pageHashes(files), policyHashes(config))).toEqual({ missing: [], stale: [] })
  })

  it('does not allow unsafe-inline or eval for scripts, and shuts off what the site does not use', () => {
    const { directives } = findPolicy(config)
    expect(directives.get('script-src')).toContain("'self'")
    expect(directives.get('script-src')).not.toContain("'unsafe-inline'")
    expect(directives.get('script-src')).not.toContain("'unsafe-eval'")
    expect(directives.get('default-src')).toEqual(["'none'"])
    expect(directives.get('object-src')).toEqual(["'none'"])
    expect(directives.get('frame-ancestors')).toEqual(["'none'"])
    expect(directives.get('base-uri')).toEqual(["'none'"])
  })

  it('finds the pages the build writes', () => {
    expect(htmlFiles(resolve(root, 'impressum')).map((f) => f.slice(root.length))).toEqual(['/impressum/index.html'])
  })
})
