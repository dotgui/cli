// Checkpoints: named snapshots of every screen and the library together, to
// diff against and put back before a big change. They live outside the .gui:
// a folder keeps them under .gx/checkpoints/ beside its screens (as undo does);
// a zipped .gui keeps them in ~/.cache/dotgui/checkpoints/, keyed by its path,
// so nothing is left next to the file you commit.
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describeSnapshots, prettyDocument, type Snapshot } from '@dotgui/kit/query'
import { CMD } from './name'
import { fail, type Workspace } from './doc'

const NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/

function folderOf(ws: Workspace): string {
  if (ws.store.kind === 'folder') return path.join(ws.dir, '.gx', 'checkpoints')
  const key = createHash('sha1').update(path.resolve(ws.file)).digest('hex').slice(0, 12)
  return path.join(os.homedir(), '.cache', 'dotgui', 'checkpoints', key)
}

/** Every screen and the library, as they are now. */
function snapshotOf(ws: Workspace): Snapshot {
  const pkg = ws.store.board()
  return { screens: { ...(pkg.documents ?? { [ws.name]: ws.markup }) }, library: pkg.library }
}

function read(ws: Workspace, name: string): Snapshot {
  const file = path.join(folderOf(ws), `${name}.json`)
  if (!existsSync(file)) fail(`no checkpoint ${name}; ${CMD} checkpoints lists them`)
  return JSON.parse(readFileSync(file, 'utf8')) as Snapshot
}

export function checkpoint(ws: Workspace, name?: string): string[] {
  const label = name ?? new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)
  if (!NAME.test(label)) fail(`"${label}" can't name a checkpoint: letters, digits, dots, dashes, underscores`)
  const folder = folderOf(ws)
  mkdirSync(folder, { recursive: true })
  const snapshot = snapshotOf(ws)
  writeFileSync(path.join(folder, `${label}.json`), JSON.stringify(snapshot))
  const count = Object.keys(snapshot.screens).length
  return [`checkpoint ${label}: ${count} screen${count === 1 ? '' : 's'}${snapshot.library !== undefined ? ' and the library' : ''}`, `${CMD} diff --since ${label} · ${CMD} restore ${label}`]
}

export function checkpoints(ws: Workspace): string[] {
  const folder = folderOf(ws)
  const files = existsSync(folder) ? readdirSync(folder).filter((file) => file.endsWith('.json')) : []
  if (!files.length) return [`no checkpoints; ${CMD} checkpoint [name] makes one`]
  return files
    .map((file) => ({ name: file.slice(0, -5), at: statSync(path.join(folder, file)).mtime }))
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map(({ name, at }) => `${name}  ${at.toISOString().slice(0, 16).replace('T', ' ')}`)
}

export function diffSince(ws: Workspace, name: string, options: { raw?: boolean } = {}): string[] {
  const lines = describeSnapshots(read(ws, name), snapshotOf(ws), { raw: options.raw, pretty: prettyDocument })
  return lines.length ? lines : [`no changes since ${name}`]
}

/** Puts every screen and the library back as the checkpoint has them; screens made since are removed. */
export async function restore(ws: Workspace, name: string): Promise<string[]> {
  const then = read(ws, name)
  const now = snapshotOf(ws)
  const store = ws.store
  const changed: string[] = []
  for (const [screen, markup] of Object.entries(then.screens)) {
    if (now.screens[screen] === undefined) {
      store.addScreen(screen, markup)
      changed.push(`${screen} (back)`)
    } else if (now.screens[screen] !== markup) {
      store.replace(screen, markup)
      changed.push(screen)
    }
  }
  for (const screen of Object.keys(now.screens)) {
    if (then.screens[screen] === undefined) {
      store.removeScreen(screen)
      changed.push(`${screen} (removed)`)
    }
  }
  if ((then.library ?? '') !== (now.library ?? '')) {
    if (then.library === undefined) fail(`${name} has no library and the design has one now; remove it by hand if that's meant`)
    store.write(ws, store.markupOf(store.screens().find((screen) => screen === ws.name || screen === path.basename(ws.name)) ?? ws.name), then.library)
    changed.push('library')
  }
  const note = await store.flush()
  return [changed.length ? `restored ${name}: ${changed.join(', ')}` : `nothing to restore: the design is as ${name} has it`, ...(note ? [note] : [])]
}
