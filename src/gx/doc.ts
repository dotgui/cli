// The design the edit commands work on, as the CLI stores it: one screen of a
// folder or of a zipped .gui, its library, an undo history for folders, and
// the board check (RFC-0058). What every host shares (parsing, handles,
// describing nodes, the lint check before a write) is @dotgui/kit/query.
import './dom'
import { CMD } from './name'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { boardPosition, getLibrary, type GuiPackage } from '@dotgui/kit/package'
import { lintBoard, previewImage } from '@dotgui/kit/rasterize'
import {
  fail, findScreen, inStyleOf, openWorkspace, pendingSave,
  type DesignSource, type Workspace as SharedWorkspace,
} from '@dotgui/kit/query'
import { readPackage, writePackage } from '../lib/package.js'

export {
  compactMarkup, declarationBlocks, describe, DesignError as GxError, fail, handleOf, isDeclaration, layoutRoot, lint,
  newErrors, openScreen, otherScreens, parse, parseFragment, resolve, serialize, short,
} from '@dotgui/kit/query'

export interface Workspace extends SharedWorkspace {
  /** Where the screen lives: a folder of .guix files, or a zipped .gui held in memory. */
  store: Store
  /** The folder (folder form), or the folder the zipped .gui sits in. */
  dir: string
  /** The screen's file (folder form), or the zipped .gui. */
  file: string
  /** Another screen of the design, opened with --screen. */
  otherScreen: boolean
}

/**
 * The two forms a design comes in. A folder (a folder-form .gui, or a folder
 * of .guix files like Popover's workspace) is read and written file by file,
 * with gx's undo history under .gx/. A zipped .gui is read into memory once;
 * edits change it there and `flush` repacks it.
 */
export interface Store extends DesignSource {
  kind: 'folder' | 'package'
  /** The library's markup (library.guix, or a zipped .gui's library), if any. */
  library(name: string): string | undefined
  /** Puts markup in place as it is: no lint check, no history (`lint --fix`). */
  replace(name: string, markup: string): void
  open(name: string, other: boolean): Workspace
  /** Writes a lint-checked edit (the screen, and the library when it changed). */
  write(ws: Workspace, next: string, nextLibrary: string | undefined): void
  undo(ws: Workspace): boolean
  /** The screen before the first edit, for `diff` without a ref. */
  base(ws: Workspace): string | null
  /** Finishes the writes (repack a zipped .gui, refresh its preview); a note to print, if any. */
  flush(): Promise<string | null>
  /** The design as a package, for the board (RFC-0058); `changed` replaces screens' markup by name. */
  board(changed?: Record<string, string>): GuiPackage
  /** A new screen file (the caller lint-checks it); fails when the name is taken. */
  addScreen(name: string, markup: string): void
  removeScreen(name: string): void
  renameScreen(from: string, to: string): void
  /** Puts a file in the package's assets (a package path like assets/icons/x.svg). */
  addAsset(packagePath: string, bytes: Uint8Array): void
}

export interface LoadOptions {
  /** A screen file by path (gx's --file), relative to the folder. */
  file?: string
  /** Another screen, by file name or part of its file or screen name. */
  screen?: string
  /** A zipped .gui keeps its preview.webp as it is. */
  noPreview?: boolean
}

/** The file name gx keeps history under: other screens' paths flattened. */
function stateName(ws: Workspace): string {
  return ws.name.replace(/[\\/]/g, '__')
}

const SCREENS_DIR = 'screens'
const LIBRARY_FILE = 'library.guix'

function workspace(store: Store, dir: string, file: string, name: string, markup: string, library: string | undefined, otherScreen: boolean): Workspace {
  return { ...openWorkspace(store, name, markup, library, otherScreen), store, dir, file, otherScreen }
}

/** Whether a path names a design: a .gui or .guix, or a folder holding .guix files. */
export function isDesignPath(arg: string): boolean {
  if (/\.guix?\/?$/i.test(arg)) return true
  try {
    return statSync(arg).isDirectory() && readdirSync(arg).some((entry) => entry.endsWith('.guix'))
  } catch {
    return false
  }
}

/**
 * The design to work on. Without `target`, the screen in the current folder:
 * `--file`, $GX_FILE, or the only .guix that isn't the library (gx's rule).
 * `target` may be a zipped .gui, a folder-form .gui, a folder of .guix files,
 * or one .guix file. With `screen`, one of the design's other screens instead.
 */
export function loadDesign(target?: string, options: LoadOptions = {}): Workspace {
  const { store, current, other } = openStore(target, options)
  return store.open(current, other)
}

/** The design's store and the screen to open, without parsing it (lint reads broken markup too). */
export function openStore(target?: string, options: LoadOptions = {}): Opened {
  if (target === undefined) return folderStore(process.cwd(), options.file ?? process.env.GX_FILE, options.screen)
  const abs = path.resolve(process.cwd(), target)
  if (!existsSync(abs)) fail(`no such file: ${target}`)
  if (statSync(abs).isDirectory()) return folderStore(abs, options.file, options.screen)
  if (/\.guix$/i.test(abs)) return folderStore(path.dirname(abs), abs, options.screen)
  return packageStore(abs, options)
}

export interface Opened {
  store: Store
  /** The screen to open by name. */
  current: string
  /** Opened with --screen. */
  other: boolean
}

/** gx's entry point, kept for its callers: the screen in the current folder. */
export function loadWorkspace(file?: string, screen?: string): Workspace {
  return loadDesign(undefined, { file, screen })
}

// ── Folder form ──

function folderStore(dir: string, file: string | undefined, screen: string | undefined): Opened {
  /** Root screens by file name, then screens/ by file name (gx lists those bare). */
  const paths = new Map<string, string>()
  const rootScreens = readdirSync(dir).filter((entry) => entry.endsWith('.guix') && entry !== LIBRARY_FILE).sort()
  const screensDir = path.join(dir, SCREENS_DIR)
  const subScreens = existsSync(screensDir) ? readdirSync(screensDir).filter((entry) => entry.endsWith('.guix')).sort() : []
  for (const entry of rootScreens) paths.set(entry, path.join(dir, entry))
  for (const entry of subScreens) if (!paths.has(entry)) paths.set(entry, path.join(screensDir, entry))
  const libraryFile = path.join(dir, LIBRARY_FILE)
  const readLibrary = (abs: string) => (existsSync(libraryFile) && path.basename(abs) !== LIBRARY_FILE ? readFileSync(libraryFile, 'utf8') : undefined)

  const store: Store = {
    kind: 'folder',
    screens: () => [...paths.keys()],
    markupOf: (name) => readFileSync(paths.get(name) ?? fail(`no screen ${name}`), 'utf8'),
    library: (name) => readLibrary(paths.get(name) ?? name),
    replace: (name, markup) => writeAtomic(paths.get(name) ?? fail(`no screen ${name}`), markup),
    open(name, other) {
      const abs = paths.get(name) ?? fail(`no screen ${name}`)
      // Other screens under screens/ keep gx's name, so their history files stay put.
      const wsName = other && abs.startsWith(screensDir + path.sep) ? path.join(SCREENS_DIR, name) : name
      return workspace(store, dir, abs, wsName, readFileSync(abs, 'utf8'), readLibrary(abs), other)
    },
    write: writeFolder,
    undo: undoFolder,
    base: baseFolder,
    flush: async () => null,
    board(changed = {}) {
      const documents: Record<string, string> = {}
      for (const name of paths.keys()) documents[name] = changed[name] ?? readFileSync(paths.get(name)!, 'utf8')
      const names = Object.keys(documents).sort()
      const library = existsSync(libraryFile) ? readFileSync(libraryFile, 'utf8') : undefined
      return { xml: documents[names[0]] ?? '', documents, primary: names[0], library, assets: folderAssets(dir) }
    },
    addScreen(name, markup) {
      if (paths.has(name)) fail(`there is already a screen ${name}`)
      // Beside the others: in screens/ when that's where they are (Popover's layout).
      const where = subScreens.length && rootScreens.length <= 1 ? screensDir : dir
      const abs = path.join(where, name)
      if (existsSync(abs)) fail(`${abs} exists`)
      writeAtomic(abs, markup)
      paths.set(name, abs)
    },
    removeScreen(name) {
      const abs = paths.get(name) ?? fail(`no screen ${name}`)
      unlinkSync(abs)
      paths.delete(name)
    },
    addAsset(packagePath, bytes) {
      if (!/^assets\/[^\0]+$/.test(packagePath) || packagePath.includes('..')) fail(`assets live under assets/: ${packagePath}`)
      const abs = path.join(dir, ...packagePath.split('/'))
      mkdirSync(path.dirname(abs), { recursive: true })
      writeFileSync(abs, bytes)
    },
    renameScreen(from, to) {
      const abs = paths.get(from) ?? fail(`no screen ${from}`)
      if (paths.has(to)) fail(`there is already a screen ${to}`)
      const next = path.join(path.dirname(abs), to)
      renameSync(abs, next)
      paths.delete(from)
      paths.set(to, next)
    },
  }

  if (screen) {
    const current = file ? path.basename(file) : rootScreens.length === 1 ? rootScreens[0] : null
    return { store, current: findScreen(store, current, screen), other: true }
  }
  let abs: string
  if (file) {
    abs = path.resolve(dir, file)
    if (!existsSync(abs)) fail(`no such file: ${file}`)
  } else if (rootScreens.length === 1) {
    abs = path.join(dir, rootScreens[0])
  } else if (rootScreens.includes('design.guix') || (rootScreens.length && /\.gui$/i.test(dir))) {
    // Several screens: design.guix, or a folder-form .gui's first document, as a zipped one opens on.
    abs = path.join(dir, rootScreens.includes('design.guix') ? 'design.guix' : rootScreens[0])
  } else {
    fail(rootScreens.length ? `several screens here (${rootScreens.join(', ')}); pass --file or --screen` : 'no .guix screen in this folder')
  }
  // A screen given by path (--file, $GX_FILE) may sit outside the folder's list.
  paths.set(path.basename(abs), abs)
  return { store, current: path.basename(abs), other: false }
}

/** A folder's assets/ by package path, so screens measure as they draw. */
function folderAssets(dir: string): Record<string, Uint8Array> {
  const assets: Record<string, Uint8Array> = {}
  const root = path.join(dir, 'assets')
  if (!existsSync(root) || !statSync(root).isDirectory()) return assets
  for (const entry of readdirSync(root, { recursive: true }) as string[]) {
    const abs = path.join(root, entry)
    if (statSync(abs).isFile()) assets[`assets/${entry.split(path.sep).join('/')}`] = new Uint8Array(readFileSync(abs))
  }
  return assets
}

// ── Zipped .gui ──

function packageStore(file: string, options: LoadOptions): Opened {
  let pkg: GuiPackage
  try {
    pkg = readPackage(file)
  } catch (error) {
    fail(`${path.basename(file)} isn't a readable .gui: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!pkg.documents || !pkg.primary) {
    pkg.documents = { 'design.guix': pkg.xml }
    pkg.primary = 'design.guix'
  }
  const documents = pkg.documents
  let primary = pkg.primary
  let dirty = false
  const label = path.basename(file)

  const store: Store = {
    kind: 'package',
    screens: () => Object.keys(documents).sort(),
    markupOf: (name) => documents[name] ?? fail(`no screen ${name} in ${label}`),
    library: () => getLibrary(pkg),
    replace(name, markup) {
      documents[name] = markup
      if (name === primary) pkg.xml = markup
      dirty = true
    },
    open: (name, other) => workspace(store, path.dirname(file), file, name, store.markupOf(name), getLibrary(pkg), other),
    write(ws, next, nextLibrary) {
      documents[ws.name] = next
      if (ws.name === primary) pkg.xml = next
      if (nextLibrary !== undefined) {
        if (pkg.libraryFiles) fail(`${label} splits its library across library/; change library tokens there, not with ${CMD} token`)
        pkg.library = nextLibrary
        if (ws.library) ws.library.markup = nextLibrary
      }
      ws.markup = next
      dirty = true
    },
    undo: () => fail(`undo works on a folder; a zipped .gui keeps no edit history. Edits that add lint errors are never written, and git is its history: ${CMD} diff ${label} shows what changed since HEAD, git checkout -- ${label} puts it back`),
    base: () => null,
    async flush() {
      if (!dirty) return null
      let note = ''
      if (!options.noPreview) {
        const result = await previewImage(pkg)
        if (result.image) {
          pkg.preview = result.image
          note = 'preview updated'
        } else {
          note = `preview skipped (${result.reason === 'no-renderer' ? 'renderer not installed' : 'did not render'})`
        }
      }
      writePackage(file, pkg)
      dirty = false
      return note || null
    },
    board(changed = {}) {
      const next = { ...documents, ...changed }
      return { ...pkg, xml: next[primary], documents: next }
    },
    addAsset(packagePath, bytes) {
      if (!/^assets\/[^\0]+$/.test(packagePath) || packagePath.includes('..')) fail(`assets live under assets/: ${packagePath}`)
      pkg.assets[packagePath] = bytes
      dirty = true
    },
    addScreen(name, markup) {
      if (documents[name] !== undefined) fail(`there is already a screen ${name} in ${label}`)
      documents[name] = markup
      dirty = true
    },
    removeScreen(name) {
      if (documents[name] === undefined) fail(`no screen ${name} in ${label}`)
      delete documents[name]
      // The first in file order opens by default now.
      if (name === primary) {
        primary = Object.keys(documents).sort()[0]
        pkg.primary = primary
        pkg.xml = documents[primary]
      }
      dirty = true
    },
    renameScreen(from, to) {
      if (documents[from] === undefined) fail(`no screen ${from} in ${label}`)
      if (documents[to] !== undefined) fail(`there is already a screen ${to} in ${label}`)
      documents[to] = documents[from]
      delete documents[from]
      if (from === primary) {
        primary = to
        pkg.primary = to
      }
      dirty = true
    },
  }

  return { store, current: options.screen ? findScreen(store, primary, options.screen) : primary, other: Boolean(options.screen) }
}

// ── Saving ──

function stateDir(ws: Workspace): string {
  const dir = path.join(ws.dir, '.gx', 'history')
  mkdirSync(dir, { recursive: true })
  return dir
}

function writeAtomic(file: string, text: string): void {
  const tmp = `${file}.gx-tmp`
  writeFileSync(tmp, text)
  renameSync(tmp, file)
}

/**
 * Writes the edited design unless it adds lint errors (then nothing changes
 * and the errors are the answer). A folder keeps the previous version for
 * undo, and the version before the first edit for diff.
 */
export function save(ws: Workspace, options: { force?: boolean } = {}): void {
  const pending = pendingSave(ws, options)
  if (pending) ws.store.write(ws, pending.next, pending.nextLibrary)
}

/**
 * RFC-0058 §6: an edit may move a screen on the board, but never onto another.
 * Runs only when the open screen's root x/y changed and the design has other
 * screens; lays the board out before and after, and refuses overlaps the edit
 * adds. Async (it draws every screen), so callers run it before `save`.
 */
export async function checkBoard(ws: Workspace): Promise<void> {
  const name = ws.store.screens().find((screen) => screen === ws.name || screen === path.basename(ws.name)) ?? ws.name
  await checkBoardChanges(ws.store, { [name]: inStyleOf(ws.markup, ws.doc) })
}

/** The same check for several screens' new markup at once (`gui run`), by screen name. */
export async function checkBoardChanges(store: Store, changed: Record<string, string>): Promise<void> {
  if (store.screens().length < 2) return
  const moved = Object.entries(changed).some(([name, next]) => {
    const was = boardPosition(store.markupOf(name))
    const now = boardPosition(next)
    return now.kind === 'placed' && !(was.kind === 'placed' && was.x === now.x && was.y === now.y)
  })
  if (!moved) return
  const overlaps = async (pkg: GuiPackage) => (await lintBoard(pkg)).filter((issue) => issue.code === 'board-overlap').map((issue) => issue.message)
  const before = new Set(await overlaps(store.board()))
  const added = (await overlaps(store.board(changed))).filter((message) => !before.has(message))
  if (added.length) fail(`not written: the screen would overlap another on the board (screens may touch, not overlap)\n${added.map((message) => `  ${message}`).join('\n')}`)
}

/** A folder's write: the previous version goes in .gx/history for undo, the first in .gx/base-* for diff. */
function writeFolder(ws: Workspace, next: string, nextLibrary: string | undefined): void {
  const history = stateDir(ws)
  const base = path.join(ws.dir, '.gx', `base-${stateName(ws)}`)
  if (!existsSync(base)) writeFileSync(base, ws.markup)
  const steps = readdirSync(history).filter((entry) => entry.endsWith('.guix')).sort()
  const nextStep = String((Number(steps.at(-1)?.split('-')[0] ?? 0) || 0) + 1).padStart(4, '0')
  writeFileSync(path.join(history, `${nextStep}-${stateName(ws)}`), ws.markup)
  if (nextLibrary !== undefined) {
    // The library before its first edit, for diff (one for every screen); empty when an edit made it.
    const before = ws.library?.markup ?? ''
    const libraryBase = path.join(ws.dir, '.gx', LIBRARY_BASE)
    if (!existsSync(libraryBase)) writeFileSync(libraryBase, before)
    // Undone with the screen's step (see undo).
    writeFileSync(path.join(history, `${nextStep}-${stateName(ws)}${LIBRARY_STEP}`), before)
    writeAtomic(path.join(ws.dir, LIBRARY_FILE), nextLibrary)
    if (ws.library) ws.library.markup = nextLibrary
  }
  writeAtomic(ws.file, next)
  ws.markup = next
}

const LIBRARY_STEP = '.library'

/** Puts back the version before the last edit. */
export function undo(ws: Workspace): boolean {
  return ws.store.undo(ws)
}

function undoFolder(ws: Workspace): boolean {
  const history = stateDir(ws)
  const step = readdirSync(history).filter((entry) => entry.endsWith(`-${stateName(ws)}`)).sort().at(-1)
  if (!step) return false
  const previous = readFileSync(path.join(history, step), 'utf8')
  writeAtomic(ws.file, previous)
  unlinkSync(path.join(history, step))
  const libraryStep = path.join(history, `${step}${LIBRARY_STEP}`)
  if (existsSync(libraryStep)) {
    const previous = readFileSync(libraryStep, 'utf8')
    // An edit made the library: undoing it removes it.
    if (previous === '') unlinkSync(path.join(ws.dir, LIBRARY_FILE))
    else writeAtomic(path.join(ws.dir, LIBRARY_FILE), previous)
    unlinkSync(libraryStep)
  }
  return true
}

export function baseMarkup(ws: Workspace): string | null {
  return ws.store.base(ws)
}

const LIBRARY_BASE = 'base-library'

/** The library before the first edit that changed it, in a folder; null when none has. */
export function baseLibrary(ws: Workspace): string | null {
  if (ws.store.kind !== 'folder') return null
  const base = path.join(ws.dir, '.gx', LIBRARY_BASE)
  return existsSync(base) ? readFileSync(base, 'utf8') : null
}

function baseFolder(ws: Workspace): string | null {
  const base = path.join(ws.dir, '.gx', `base-${stateName(ws)}`)
  return existsSync(base) ? readFileSync(base, 'utf8') : null
}
