#!/usr/bin/env node
// A seed's AGENTS.md is Base's sections, rendered
// from foundation/template/AGENTS.md with the seed's own name, repository and
// run site domain, followed by the seed's own sections, kept as they are.
//
//   node foundation/seed-agents.mjs [--write] [--repository OWNER/REPO] SEED_DIR...
//   node foundation/seed-agents.mjs --check-base
//
// Without --write it only reports. --check-base (Base's CI) checks the
// template's own sections against Base's reference seed. Either way it refuses a seed whose result
// names a missing file or another seed, or has seed notes over 40 lines.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

export const templatePath = resolve(import.meta.dirname, 'template/AGENTS.md')
// The line that ends Base's sections in a rendered AGENTS.md.
const marker = "<!-- The sections above are Base's"
const seedLineLimit = 40

const readJson = (root, path) => { try { return JSON.parse(readFileSync(join(root, path), 'utf8')) } catch { return undefined } }

// `<!-- if PATH -->...<!-- end if -->` keeps its text only when the seed has PATH.
export function renderAgents(template, { name, repository, domain }, root) {
  return template
    .replace(/<!-- if (\S+) -->\n([\s\S]*?)<!-- end if -->\n/g, (_, path, body) => root && existsSync(join(root, path)) ? body : '')
    .replaceAll('{{name}}', name).replaceAll('{{repository}}', repository).replaceAll('{{domain}}', domain)
}

function originRepository(root) {
  try {
    const url = execFileSync('git', ['-C', root, 'remote', 'get-url', 'origin'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    return url.match(/github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?$/)?.[1]
  } catch { return undefined }
}

export function seedIdentity(root, { repository } = {}) {
  const seed = readJson(root, 'seed.json') ?? {}
  const raw = seed.name ?? seed.id
  const name = raw && raw === raw.toLowerCase() ? raw[0].toUpperCase() + raw.slice(1) : raw
  const run = readJson(root, 'src/site/run.json')
  repository ??= originRepository(root) ?? run?.repository?.match(/github\.com\/([\w.-]+\/[\w.-]+)/)?.[1]
  const domain = readJson(root, 'deploy-site.json')?.domain
  const lacking = [!name && 'seed.json has no name', !repository && 'no public repository (pass --repository OWNER/REPO)', !domain && 'deploy-site.json has no domain'].filter(Boolean)
  if (lacking.length) throw new Error(`${root}: ${lacking.join('; ')}`)
  return { name, repository, domain }
}

// Older AGENTS.md files carry Base's sections under these headings, and these
// paragraphs from Base's older preamble.
const baseHeadings = [/^Launch for review$/, /^Run it locally$/, /^Set up for a company$/, /^Set up .+ for a (?:business|company)$/, /^Adapt, update and move data$/]
const genericTitles = /^# (?:Agent instructions|AGENTS\.md|Run it locally|.+: agent instructions)\s*$/
const basePreamble = ['For a product that offers data move-in', '```text\n/app/import', 'Upload a supported source export', 'This technical foundation has no product import screen', 'This repository is a complete product you can run as it is']

// The seed's own part of an existing AGENTS.md: everything after the marker,
// or for an older file every section that is not Base's.
export function seedSections(doc, name) {
  const at = doc.indexOf(marker)
  if (at >= 0) return doc.slice(doc.indexOf('\n', at) + 1).trim()
  const [preamble, ...sections] = doc.split(/^(?=## )/m)
  const lines = preamble.trimStart().split('\n')
  const title = lines[0]?.startsWith('# ') ? lines.shift() : undefined
  const intro = lines.join('\n').trim().split(/\n{2,}/).filter(paragraph => !basePreamble.some(start => paragraph.startsWith(start))).join('\n\n')
  const kept = sections.filter(section => !baseHeadings.some(heading => heading.test(section.split('\n')[0].slice(3).trim())))
  if (intro) kept.unshift(`## ${title && !genericTitles.test(title) ? title.slice(2).trim() : `About ${name}`}\n\n${intro}\n`)
  return kept.join('').trim()
}

const fileName = /\.(?:md|json|jsonc|mjs|cjs|js|ts|tsx|mts|sql|ya?ml|css|sh|py|toml|html)$/
const ignoredRoots = ['node_modules/', 'dist/', '.wrangler/', '.cache/', '.rer/', '.rer-home/', 'exports/', '.output/', '.tanstack/', '.seed/', 'test-results/', 'playwright-report/', '.dev.vars']

// Every repository path the Markdown names in code (inline or fenced) or as a
// relative link. Placeholders, packages, URLs and absolute paths are not paths.
export function namedPaths(markdown) {
  const words = []
  const fenced = markdown.replace(/^```[^\n]*\n([\s\S]*?)^```/gm, (_, body) => { words.push(...body.split(/[\s"'=()]+/)); return '' })
  for (const [, code] of fenced.matchAll(/`([^`\n]+)`/g)) words.push(...code.split(/[\s"'=()]+/))
  for (const [, href] of markdown.matchAll(/\]\(([^)\s]+)\)/g)) if (!/^(?:[a-z]+:|#)/.test(href)) words.push(href.split('#')[0])
  const paths = new Set()
  for (let word of words) {
    word = word.replace(/^\.\//, '').replace(/[.,;:]+$/, '')
    if (!/^[\w.][\w.\/-]*$/.test(word) || word.includes('..') || word.startsWith('.') && !word.includes('/')) continue
    if (word.split('/').some(part => /^[A-Z][A-Z_]+$/.test(part))) continue // PATH, SEED_ROOT
    // A folder written with its trailing slash is a place to put files, which may not exist yet.
    if (fileName.test(word) || word.includes('/') && !word.endsWith('/')) paths.add(word)
  }
  return [...paths]
}

function trackedFiles(root) {
  try {
    const listed = execFileSync('git', ['-C', root, 'ls-tree', '-r', '--name-only', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 })
    return listed.split('\n').filter(Boolean)
  } catch { return [] }
}

export function missingPaths(root, markdown) {
  const files = trackedFiles(root), known = new Set(files)
  for (const file of files) for (let at = file.indexOf('/'); at > 0; at = file.indexOf('/', at + 1)) known.add(file.slice(0, at))
  const topLevel = new Set([...known].map(path => path.split('/')[0]))
  const ignored = path => ignoredRoots.some(prefix => path === prefix.replace(/\/$/, '') || path.startsWith(prefix)) || path.endsWith('.rer') || path.endsWith('.tsbuildinfo')
  return namedPaths(markdown).filter(path => {
    if (ignored(path) || known.has(path) || existsSync(join(root, path))) return false
    // A bare word with a slash and no file name is a path only under a real top-level folder.
    if (!fileName.test(path) && !topLevel.has(path.split('/')[0]) && !existsSync(join(root, path.split('/')[0]))) return false
    // A path written relative to the folder it lives in is still the repository's.
    return ![...known].some(file => file.endsWith(`/${path}`))
  })
}

// Another seed's repository or site, or the empty foundation's description.
export function foreignNames(markdown, { repository, domain }) {
  const own = new Set([repository.split('/')[1], domain.replace(/\.com$/, '')])
  const found = new Set()
  for (const [text, repo] of markdown.matchAll(/(?:just-every|runeditrun)\/(run-[a-z0-9-]+)/g)) if (!own.has(repo)) found.add(text)
  for (const [text, site] of markdown.matchAll(/\b(run-[a-z0-9-]+)\.com\b/g)) if (!own.has(site)) found.add(text)
  for (const [text] of markdown.matchAll(/\brun-foundation\b|\b(?:technical|empty|bare) foundation\b|\bWork on this foundation\b|\bno product domain\b/gi)) found.add(text)
  return [...found]
}

export function regenerate(root, { write = false, repository, template = readFileSync(templatePath, 'utf8') } = {}) {
  const identity = seedIdentity(root, { repository })
  const path = join(root, 'AGENTS.md')
  const before = existsSync(path) ? readFileSync(path, 'utf8') : ''
  const rendered = renderAgents(template, identity, root)
  const end = rendered.indexOf('\n', rendered.indexOf(marker)) + 1
  const base = rendered.slice(0, end)
  const own = seedSections(before, identity.name) || rendered.slice(end).trim()
  const doc = `${base}\n${own}\n`
  const missing = missingPaths(root, doc), foreign = foreignNames(doc, identity)
  const seedLines = own.split(/\r?\n/).length
  const refused = missing.length > 0 || foreign.length > 0 || seedLines > seedLineLimit
  if (write && !refused) writeFileSync(path, doc)
  return { identity, doc, changed: doc !== before, missing, foreign, seedLines, refused }
}

function report(root, result) {
  const problems = [
    ...result.missing.map(path => `names ${path}, which the repository lacks`),
    ...result.foreign.map(text => `names "${text}", which is not ${result.identity.name}`),
    ...(result.seedLines > seedLineLimit ? [`has ${result.seedLines} seed lines (limit ${seedLineLimit}). Move detailed instructions to the seed's maintained docs and link them here`] : []),
  ]
  return problems.length
    ? `REFUSED ${root}: AGENTS.md ${problems.join('; ')}. Fix the seed's own sections (below the Base marker), then run this again.`
    : `${result.changed ? 'REGENERATED' : 'UNCHANGED'} ${root}`
}

// Base's sections name only files a seed has (Base's reference seed is a
// complete one), and only the seed they are rendered for.
export function checkBase() {
  // Any real public repository serves; the check is about the seed's name and site.
  const identity = { name: 'Lantern', repository: 'runeditrun/base', domain: 'run-lantern.com' }
  const reference = resolve(import.meta.dirname, '../default-seed')
  const rendered = renderAgents(readFileSync(templatePath, 'utf8'), identity, reference)
  const end = rendered.indexOf(marker)
  const sections = rendered.slice(0, end)
  return [
    ...(end < 0 ? ['the missing seed section marker'] : []),
    ...(seedSections(rendered, identity.name).split(/\r?\n/).length > seedLineLimit ? [`more than ${seedLineLimit} seed lines`] : []),
    ...(rendered.includes('{{') ? ['an unrendered {{placeholder}}'] : []),
    ...foreignNames(sections, identity).map(text => `"${text}"`),
    ...missingPaths(reference, sections),
  ]
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href && process.argv[2] === '--check-base') {
  const problems = [...new Set(checkBase())]
  if (problems.length) { console.error(`foundation/template/AGENTS.md's Base sections name what a seed lacks: ${problems.join(', ')}.`); process.exitCode = 1 }
  else console.log("foundation/template/AGENTS.md: Base's sections name only files a seed has.")
} else if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const args = process.argv.slice(2), roots = []
  let write = false, repository
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--write') write = true
    else if (args[i] === '--repository') repository = args[++i]
    else if (args[i] === '--help') { console.log('node foundation/seed-agents.mjs [--write] [--repository OWNER/REPO] SEED_DIR...'); process.exit(0) }
    else roots.push(args[i])
  }
  if (!roots.length || repository && roots.length > 1) { console.error('Name one or more seed checkouts (--repository takes exactly one).'); process.exit(2) }
  let failed = false
  for (const root of roots) {
    try {
      const result = regenerate(resolve(root), { write, repository })
      failed ||= result.refused
      const line = report(basename(resolve(root)), result)
      ;(result.refused ? console.error : console.log)(write || result.refused ? line : line.replace(/^REGENERATED/, 'WOULD CHANGE'))
    } catch (error) { failed = true; console.error(`REFUSED ${root}: ${error.message}`) }
  }
  process.exitCode = failed ? 1 : 0
}
