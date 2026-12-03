// `gui diff <design> <ref>`: what changed since a git commit, as a short list a
// coding agent can act on ("Card: radius 8→12", "Header: subtitle removed",
// "new screen: Settings"), not a line diff of the markup. --raw gives the lines.
// This reads the snapshots from git; @dotgui/kit/query describes them.
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { unpack, getLibrary } from '@dotgui/kit/package'
import { describeSnapshots, screenLabel, type Snapshot } from '@dotgui/kit/query'
import { CMD } from './name'
import { fail, type LoadOptions } from './doc'
import { readPackage } from '../lib/package.js'

// ── Reading a design from git ──

function git(args: string[], cwd: string): Buffer | null {
  try {
    return execFileSync('git', args, { cwd, stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 256 * 1024 * 1024 })
  } catch {
    return null
  }
}

function requireRepo(cwd: string, ref: string): void {
  if (git(['rev-parse', '--git-dir'], cwd) === null) fail(`${CMD} diff <ref> reads the design from git, and ${cwd} isn't in a git repository`)
  if (git(['rev-parse', '--verify', '--quiet', `${ref}^{commit}`], cwd) === null) fail(`no commit ${ref} in this repository`)
}

const SCREEN_FILE = /^(?:screens\/)?[^/]+\.guix$/

function folderSnapshot(dir: string): Snapshot {
  const snapshot: Snapshot = { screens: {} }
  const take = (rel: string) => {
    const text = readFileSync(path.join(dir, rel), 'utf8')
    if (rel === 'library.guix') snapshot.library = text
    else snapshot.screens[rel] = text
  }
  for (const entry of readdirSync(dir).sort()) if (entry.endsWith('.guix')) take(entry)
  const screens = path.join(dir, 'screens')
  if (existsSync(screens) && statSync(screens).isDirectory()) {
    for (const entry of readdirSync(screens).sort()) if (entry.endsWith('.guix')) take(`screens/${entry}`)
  }
  return snapshot
}

function folderAt(dir: string, ref: string): Snapshot {
  const snapshot: Snapshot = { screens: {} }
  // Paths come back relative to `dir`.
  const listed = git(['ls-tree', '-r', '--name-only', ref, '--', '.'], dir)?.toString('utf8').split('\n').filter(Boolean) ?? []
  for (const rel of listed.filter((entry) => SCREEN_FILE.test(entry)).sort()) {
    const text = git(['show', `${ref}:./${rel}`], dir)?.toString('utf8')
    if (text === undefined) continue
    if (rel === 'library.guix') snapshot.library = text
    else snapshot.screens[rel] = text
  }
  return snapshot
}

function packageSnapshot(bytes: Uint8Array): Snapshot {
  const pkg = unpack(bytes)
  return { screens: pkg.documents ? { ...pkg.documents } : { 'design.guix': pkg.xml }, library: getLibrary(pkg) }
}

/** The design as it is now and as it was at `ref`; `then` is empty when the design is new since. */
function snapshots(target: string | undefined, ref: string): { now: Snapshot; then: Snapshot; label: string } {
  const abs = path.resolve(process.cwd(), target ?? '.')
  if (!existsSync(abs)) fail(`no such file: ${target}`)
  if (statSync(abs).isDirectory()) {
    requireRepo(abs, ref)
    return { now: folderSnapshot(abs), then: folderAt(abs, ref), label: path.basename(abs) }
  }
  const dir = path.dirname(abs)
  const name = path.basename(abs)
  requireRepo(dir, ref)
  const old = git(['show', `${ref}:./${name}`], dir)
  if (/\.guix$/i.test(name)) {
    // One screen, with the library beside it.
    const library = path.join(dir, 'library.guix')
    const oldLibrary = git(['show', `${ref}:./library.guix`], dir)?.toString('utf8')
    return {
      now: { screens: { [name]: readFileSync(abs, 'utf8') }, library: existsSync(library) ? readFileSync(library, 'utf8') : undefined },
      then: { screens: old ? { [name]: old.toString('utf8') } : {}, library: oldLibrary },
      label: name,
    }
  }
  let now: Snapshot
  try {
    const pkg = readPackage(abs)
    now = { screens: pkg.documents ? { ...pkg.documents } : { 'design.guix': pkg.xml }, library: getLibrary(pkg) }
  } catch (error) {
    fail(`${name} isn't a readable .gui: ${error instanceof Error ? error.message : String(error)}`)
  }
  let then: Snapshot = { screens: {} }
  if (old) {
    try {
      then = packageSnapshot(new Uint8Array(old))
    } catch {
      fail(`${name} at ${ref} isn't a readable .gui`)
    }
  }
  return { now, then, label: name }
}

export function gitDiffCommand(
  target: string | undefined,
  ref: string,
  options: LoadOptions & { raw?: boolean; limit?: number; pretty: (markup: string) => string },
): string[] {
  const { now, then, label } = snapshots(target, ref)
  if (!Object.keys(then.screens).length && then.library === undefined) {
    return [`${label} isn't in git at ${ref}: it's new (${Object.keys(now.screens).length} screen${Object.keys(now.screens).length === 1 ? '' : 's'})`]
  }
  // --screen narrows to one screen.
  if (options.screen) {
    const wanted = options.screen.toLowerCase()
    const pick = (snapshot: Snapshot): Snapshot => ({
      screens: Object.fromEntries(Object.entries(snapshot.screens).filter(([name, markup]) =>
        name.toLowerCase().includes(wanted) || screenLabel(name, markup).toLowerCase().includes(wanted))),
    })
    return limitLines(describeSnapshots(pick(then), pick(now), options), options.limit, ref)
  }
  return limitLines(describeSnapshots(then, now, options), options.limit, ref)
}

function limitLines(lines: string[], limit: number | undefined, ref: string): string[] {
  if (!lines.length) return [`no changes since ${ref}`]
  const max = limit ?? 40
  return lines.length > max ? [...lines.slice(0, max), `… +${lines.length - max} more; pass --limit, or --raw for the line diff`] : lines
}
