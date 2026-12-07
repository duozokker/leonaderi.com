/**
 * Keeps the Content-Security-Policy in vercel.json in step with the inline scripts of the pages.
 *
 * The policy allows inline scripts by hash only. A hash is of the exact text between <script> and </script>, so it
 * changes with every edit of an inline script, even a space. This tool reads every HTML file of a folder, computes
 * the hashes and compares them with the ones in vercel.json:
 *
 *   node tools/csp.ts [dir]            check (default dir: dist); exits 1 and says what differs. Runs at the end of `npm run build`.
 *   node tools/csp.ts [dir] --write    rewrite the script hashes in vercel.json (run it after editing an inline script)
 *
 * tests/csp.test.ts runs the same check on the source pages, so a stale hash shows up in `npm test` before a build.
 */
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

/** Script types a browser runs; anything else (application/ld+json, importmap) is data and needs no hash. */
const RUNS = new Set(['', 'module', 'text/javascript', 'application/javascript'])

export function sha256(text: string): string {
  return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`
}

/** The hashes of the inline scripts in one HTML text (scripts with a `src` are not inline). */
export function inlineScriptHashes(html: string): string[] {
  const found: string[] = []
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1]
    if (/\ssrc\s*=/i.test(` ${attrs}`)) continue
    const type = /\stype\s*=\s*["']?([^"'\s>]*)/i.exec(` ${attrs}`)?.[1]?.toLowerCase() ?? ''
    if (!RUNS.has(type)) continue
    found.push(sha256(m[2]))
  }
  return found
}

/** All HTML files below a folder, as paths. */
export function htmlFiles(dir: string): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (name === 'node_modules' || name === 'assets') continue
    if (statSync(path).isDirectory()) out.push(...htmlFiles(path))
    else if (name.endsWith('.html')) out.push(path)
  }
  return out.sort()
}

/** The sorted, unique hashes of all inline scripts in the given HTML files. */
export function pageHashes(files: string[]): string[] {
  return [...new Set(files.flatMap((file) => inlineScriptHashes(readFileSync(file, 'utf8'))))].sort()
}

type Header = { key: string; value: string }
type Config = { headers?: { source: string; headers: Header[] }[] }

/** The Content-Security-Policy header of vercel.json (the first one found). */
export function findPolicy(config: Config): { header: Header; directives: Map<string, string[]> } {
  for (const rule of config.headers ?? []) {
    for (const header of rule.headers) {
      if (header.key.toLowerCase() !== 'content-security-policy') continue
      const directives = new Map<string, string[]>()
      for (const part of header.value.split(';')) {
        const [name, ...values] = part.trim().split(/\s+/)
        if (name) directives.set(name, values)
      }
      return { header, directives }
    }
  }
  throw new Error('vercel.json has no Content-Security-Policy header')
}

const HASH = /^'sha256-[A-Za-z0-9+/=]+'$/

/** The script hashes the policy allows. */
export function policyHashes(config: Config): string[] {
  return (findPolicy(config).directives.get('script-src') ?? []).filter((v) => HASH.test(v)).sort()
}

/** What differs between the hashes the pages have and the ones the policy allows. */
export function compare(pages: string[], policy: string[]): { missing: string[]; stale: string[] } {
  return { missing: pages.filter((h) => !policy.includes(h)), stale: policy.filter((h) => !pages.includes(h)) }
}

/** The policy text with its script hashes replaced. */
export function withHashes(value: string, hashes: string[]): string {
  return value
    .split(';')
    .map((part) => {
      const [name, ...values] = part.trim().split(/\s+/)
      if (name !== 'script-src') return part
      return ` ${[name, ...values.filter((v) => !HASH.test(v)), ...hashes].join(' ')}`
    })
    .join(';')
    .trim()
}

function main(): void {
  const args = process.argv.slice(2)
  const write = args.includes('--write')
  const dir = resolve(args.find((a) => !a.startsWith('--')) ?? 'dist')
  const configPath = resolve(import.meta.dirname, '../vercel.json')
  const config = JSON.parse(readFileSync(configPath, 'utf8')) as Config
  const pages = pageHashes(htmlFiles(dir))
  const { missing, stale } = compare(pages, policyHashes(config))
  if (!missing.length && !stale.length) {
    console.log(`csp: ${pages.length} inline script hash(es) in ${dir} match vercel.json`)
    return
  }
  if (write) {
    const { header } = findPolicy(config)
    header.value = withHashes(header.value, pages)
    writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`)
    console.log(`csp: vercel.json now allows ${pages.length} inline script hash(es)`)
    return
  }
  for (const h of missing) console.error(`csp: an inline script has hash ${h}, which vercel.json does not allow`)
  for (const h of stale) console.error(`csp: vercel.json allows ${h}, which no page has any more`)
  console.error('csp: the browser would block these scripts. Run `node tools/csp.ts --write` and commit vercel.json.')
  process.exit(1)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main()
