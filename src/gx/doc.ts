// The design the edit commands work on: one screen (of a folder, or of a
// zipped .gui), the read-only library, handles for nodes, compact markup for
// showing them, and saving with a lint check (and, in a folder, an undo history).
// Ported from Popover's gx (tools/gx/doc.ts).
import { CMD } from './name'
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { DOMParser, XMLSerializer } from './dom'
import { lintMarkup, type LintIssue } from '@dotgui/kit/lint'
import { elementAt, pathOf } from '@dotgui/kit/edit'
import { boardPosition, getLibrary, type GuiPackage } from '@dotgui/kit/package'
import { lintBoard, previewImage } from '@dotgui/kit/rasterize'
import { readPackage, writePackage } from '../lib/package.js'

export const BOOLEAN_ATTRS = ['clip', 'mask', 'mask-invert', 'wrap', 'abs', 'truncate', 'reverse-z', 'template']
const BARE_BOOL = new RegExp(`(\\s)(${BOOLEAN_ATTRS.join('|')})(?=\\s|/|>)`, 'g')
export const LAYOUT_TAGS = new Set(['frame', 'col', 'row', 'grid', 'stack'])
const DECLARATION_TAGS = new Set(['mode', 'modes', 'tokens', 'styles', 'fonts', 'components', 'library'])
/** Attribute values longer than this are shortened when shown. */
const LONG_VALUE = 120
export const ELIDED = /‹\d+ chars›/

export class GxError extends Error {}

export function fail(message: string): never {
  throw new GxError(message)
}

export function parse(markup: string): Document | null {
  const sanitized = markup.replace(BARE_BOOL, '$1$2="true"').replace(/&(?!amp;|lt;|gt;|quot;|apos;|#)/g, '&amp;')
  const doc = new DOMParser().parseFromString(sanitized, 'application/xml')
  if (doc.querySelector('parsererror') || doc.documentElement?.tagName !== 'gui') return null
  return doc
}

/** Markup for a node; booleans go back to the bare form (`clip`) unless `bareBooleans` is false. */
export function serialize(node: Node, bareBooleans = true): string {
  let xml = new XMLSerializer().serializeToString(node)
  if (bareBooleans) for (const name of BOOLEAN_ATTRS) xml = xml.replace(new RegExp(`\\s${name}="true"`, 'g'), ` ${name}`)
  return xml
}

/** Layers parsed from a markup fragment, ready to go into `doc`. */
export function parseFragment(doc: Document, markup: string): Element[] {
  if (ELIDED.test(markup)) fail(`markup has a shortened value (‹N chars›) from \`${CMD} show\`; set attributes with \`${CMD} set\`, or read the node with \`${CMD} show --full\``)
  const wrapper = parse(`<gui version="0.4.4">${markup}</gui>`)
  if (!wrapper) fail('markup is not well-formed XML')
  const elements = Array.from(wrapper.documentElement.children)
  if (!elements.length) fail('no elements in the markup')
  return elements.map((el) => doc.importNode(el, true) as Element)
}

export interface Workspace {
  /** Where the screen lives: a folder of .guix files, or a zipped .gui held in memory. */
  store: Store
  /** The folder (folder form), or the folder the zipped .gui sits in. */
  dir: string
  /** The screen's file (folder form), or the zipped .gui. */
  file: string
  name: string
  markup: string
  doc: Document
  library: { markup: string; doc: Document } | null
  /** A token op changed the library; save writes it with the screen. */
  libraryChanged?: boolean
  /** Another screen of the design, opened with --screen. */
  otherScreen: boolean
}

/**
 * The two forms a design comes in. A folder (a folder-form .gui, or a folder
 * of .guix files like Popover's workspace) is read and written file by file,
 * with gx's undo history under .gx/. A zipped .gui is read into memory once;
 * edits change it there and `flush` repacks it.
 */
export interface Store {
  kind: 'folder' | 'package'
  /** Every screen but the library, by the name --screen and `screens` use. */
  screens(): string[]
  markupOf(name: string): string
  /** The library's markup (library.guix, or a zipped .gui's library), if any. */
  library(name: string): string | undefined
  /** Puts markup in place as it is: no lint check, no history (`lint --fix`). */
  replace(name: string, markup: string): void
  /** The screen by name; `other` when it isn't the one opened by default. */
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

function screenName(markup: string): string {
  return markup.match(/<gui\b[^>]*\bname="([^"]*)"/)?.[1] ?? ''
}

/** The design's screens other than this one. */
export function otherScreens(ws: Workspace): string[] {
  return ws.store.screens().filter((name) => name !== ws.name && name !== path.basename(ws.name))
}

/** Another screen of the design, opened to look at or edit. */
export function openScreen(ws: Workspace, name: string): Workspace {
  return ws.store.open(name, true)
}

/** A screen by file name, or by part of its file or screen name ("cart"). */
function findScreen(store: Store, current: string | null, query: string): string {
  const files = store.screens().filter((name) => name !== current)
  const wanted = query.toLowerCase().replace(/^screens\//, '')
  const exact = files.find((file) => file.toLowerCase() === wanted || file.toLowerCase() === `${wanted}.guix`)
  if (exact) return exact
  const matches = files.filter((file) => file.toLowerCase().includes(wanted) || screenName(store.markupOf(file)).toLowerCase().includes(wanted))
  if (matches.length === 1) return matches[0]
  if (!files.length) fail('no other screens in this design')
  fail(matches.length ? `"${query}" matches ${matches.join(', ')}; pick one` : `no other screen matches "${query}"; ${CMD} screens lists them`)
}

function workspace(store: Store, dir: string, file: string, name: string, markup: string, library: string | undefined, otherScreen: boolean): Workspace {
  const doc = parse(markup)
  if (!doc) fail(`${name} doesn't parse as dotgui markup; fix it with ${CMD} lint`)
  let parsedLibrary: Workspace['library'] = null
  if (library !== undefined) {
    const libraryDoc = parse(library)
    if (libraryDoc) parsedLibrary = { markup: library, doc: libraryDoc }
  }
  return { store, dir, file, name, markup, doc, library: parsedLibrary, otherScreen }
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
  const primary = pkg.primary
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
        ws.library!.markup = nextLibrary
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
  }

  return { store, current: options.screen ? findScreen(store, primary, options.screen) : primary, other: Boolean(options.screen) }
}

// ── Handles ──
// A node's handle is its layer path from <gui>, dot-separated ("4.0.2"), the
// same path the editor's layers use. Library nodes read as "lib:4.0.2".

export function handleOf(el: Element, library = false): string {
  return `${library ? 'lib:' : ''}${pathOf(el).join('.')}`
}

export function resolve(ws: Workspace, handle: string): Element {
  if (handle.startsWith('#')) {
    const el = ws.doc.querySelector(`[id="${handle.slice(1)}"]`)
    if (!el) fail(`no node with id ${handle.slice(1)}`)
    return el
  }
  if (handle.startsWith('lib:')) fail(`${handle} is in library.guix, which is read-only`)
  if (!/^\d+(\.\d+)*$/.test(handle)) fail(`not a handle: ${handle} (handles look like 4.0.2; find them with ${CMD} outline or ${CMD} find)`)
  const el = elementAt(ws.doc, handle.split('.').map(Number))
  if (!el) fail(`no node at ${handle}; handles shift after inserts, moves and deletes, so look again with ${CMD} outline`)
  return el
}

/** The screen's one root node: a layout, or e.g. an instance of a whole-screen component. */
export function layoutRoot(doc: Document): Element | null {
  return Array.from(doc.documentElement.children).find((child) => !DECLARATION_TAGS.has(child.tagName)) ?? null
}

/** The blocks that declare things, at the top level or inside a <library> wrapper. */
export function declarationBlocks(doc: Document, tag: string): Element[] {
  return Array.from(doc.documentElement.querySelectorAll(`:scope > ${tag}, :scope > library > ${tag}`))
}

export function isDeclaration(el: Element): boolean {
  for (let node: Element | null = el; node && node.parentElement; node = node.parentElement) {
    if (DECLARATION_TAGS.has(node.tagName) && node.parentElement.tagName === 'gui') return true
  }
  return false
}

// ── Describing nodes ──

export function short(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean
}

/** An instance's attributes that aren't its props, left out of its one-line description. */
const INSTANCE_NOISE = new Set([
  'component', 'name', 'id', 'w', 'h', 'x', 'y', 'source', 'source-id', 'radius', 'fill', 'border',
  'opacity', 'p', 'pt', 'pr', 'pb', 'pl', 'gap', 'align', 'role', 'slot', 'abs', 'clip',
])

/** One line for a node: `row "Header" 390×56 role=toolbar`. */
export function describe(el: Element): string {
  const parts: string[] = [el.tagName]
  const component = el.getAttribute('component')
  if (component) parts.push(component)
  const label = el.getAttribute('name') ?? (el.tagName === 'text' ? el.getAttribute('value') : null)
  if (label) parts.push(`"${short(label, 40)}"`)
  const value = el.getAttribute('value')
  if (el.tagName === 'text' && el.getAttribute('name') && value && value !== el.getAttribute('name')) parts.push(`= "${short(value, 40)}"`)
  if (el.tagName === 'instance') {
    const props = Array.from(el.attributes)
      .filter((attr) => !INSTANCE_NOISE.has(attr.name))
      .slice(0, 3)
      .map((attr) => `${attr.name}="${short(attr.value, 24)}"`)
    parts.push(...props)
  }
  const w = el.getAttribute('w')
  const h = el.getAttribute('h')
  if (w || h) parts.push(`${w ?? '·'}×${h ?? '·'}`)
  for (const attr of ['role', 'slot', 'id']) {
    const value = el.getAttribute(attr)
    if (value) parts.push(`${attr}=${value}`)
  }
  return parts.join(' ')
}

function attrText(el: Element, full: boolean): string {
  return Array.from(el.attributes).map((attr) => {
    let value = attr.value
    if (!full && value.length > LONG_VALUE) value = `‹${value.length} chars›`
    if (attr.value === 'true' && BOOLEAN_ATTRS.includes(attr.name)) return ` ${attr.name}`
    return ` ${attr.name}="${value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}"`
  }).join('')
}

/**
 * The node as indented markup, one element per line. Below `depth` levels the
 * children collapse to a comment naming how to see them; long values shorten.
 */
export function compactMarkup(el: Element, options: { depth?: number; full?: boolean; library?: boolean } = {}): string {
  const depth = options.depth ?? Infinity
  const lines: string[] = []
  const walk = (node: Element, level: number) => {
    const indent = '  '.repeat(level)
    const open = `<${node.tagName}${attrText(node, Boolean(options.full))}`
    const children = Array.from(node.children)
    const text = children.length ? '' : (node.textContent ?? '').trim()
    if (!children.length && !text) {
      lines.push(`${indent}${open} />`)
    } else if (text) {
      lines.push(`${indent}${open}>${text.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</${node.tagName}>`)
    } else if (level >= depth) {
      lines.push(`${indent}${open}><!-- ${children.length} inside: ${CMD} show ${handleOf(node, options.library)} --></${node.tagName}>`)
    } else {
      lines.push(`${indent}${open}>`)
      for (const child of children) walk(child, level + 1)
      lines.push(`${indent}</${node.tagName}>`)
    }
  }
  walk(el, 0)
  return lines.join('\n')
}

// ── Saving ──

function issueKey(issue: LintIssue): string {
  return `${issue.level}|${issue.message}`
}

export function lint(ws: Workspace, markup: string) {
  return lintMarkup(markup, { library: ws.library?.markup })
}

/** Lint errors in `next` that the file didn't already have (against `nextLibrary` when the library changed too). */
export function newErrors(ws: Workspace, next: string, nextLibrary?: string): LintIssue[] {
  return addedIssues(lint(ws, ws.markup).errors, lintMarkup(next, { library: nextLibrary ?? ws.library?.markup }).errors)
}

function addedIssues(was: LintIssue[], now: LintIssue[]): LintIssue[] {
  const before = new Map<string, number>()
  for (const issue of was) before.set(issueKey(issue), (before.get(issueKey(issue)) ?? 0) + 1)
  const added: LintIssue[] = []
  for (const issue of now) {
    const left = before.get(issueKey(issue)) ?? 0
    if (left > 0) before.set(issueKey(issue), left - 1)
    else added.push(issue)
  }
  return added
}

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
 * and the errors are the answer). Keeps the previous version for `gx undo`,
 * and the version before the first edit for `gx diff`.
 */
/**
 * The document serialized in the style of the markup it was read from (`<x />`,
 * bare or ="true" booleans, a final newline), so only real changes show up as
 * changes. gx kept the screen's style; the library keeps its own too.
 */
function inStyleOf(markup: string, doc: Document): string {
  BARE_BOOL.lastIndex = 0
  let next = serialize(doc, BARE_BOOL.test(markup))
  if (markup.includes(' />') && !markup.includes('"/>')) next = next.replace(/(\S)\/>/g, '$1 />')
  if (markup.endsWith('\n') && !next.endsWith('\n')) next += '\n'
  return next
}

export function save(ws: Workspace, options: { force?: boolean } = {}): void {
  // Keep the file's own style (`<x />`, bare or ="true" booleans, a final
  // newline), so only real changes show up as changes.
  const next = inStyleOf(ws.markup, ws.doc)
  const library = ws.library && ws.libraryChanged ? ws.library : null
  const nextLibrary = library ? inStyleOf(library.markup, library.doc) : undefined
  const libraryChanged = library !== null && nextLibrary !== library.markup
  if (next === ws.markup && !libraryChanged) return
  if (!options.force) {
    // The library is checked on its own, and the screen against it.
    const errors = [
      ...(libraryChanged ? addedIssues(lintMarkup(library.markup).errors, lintMarkup(nextLibrary!).errors) : []),
      ...newErrors(ws, next, libraryChanged ? nextLibrary : undefined),
    ]
    if (errors.length) {
      const list = errors.slice(0, 6).map((issue) => `  ${issue.where ? `${issue.where}: ` : ''}${issue.message}`).join('\n')
      fail(`not written: the edit adds ${errors.length} lint error${errors.length === 1 ? '' : 's'}\n${list}${errors.length > 6 ? `\n  +${errors.length - 6} more` : ''}`)
    }
  }
  ws.store.write(ws, next, libraryChanged ? nextLibrary : undefined)
}

/**
 * RFC-0058 §6: an edit may move a screen on the board, but never onto another.
 * Runs only when the open screen's root x/y changed and the design has other
 * screens; lays the board out before and after, and refuses overlaps the edit
 * adds. Async (it draws every screen), so callers run it before `save`.
 */
export async function checkBoard(ws: Workspace): Promise<void> {
  if (ws.store.screens().length < 2) return
  const next = inStyleOf(ws.markup, ws.doc)
  const was = boardPosition(ws.markup)
  const now = boardPosition(next)
  if (now.kind !== 'placed' || (was.kind === 'placed' && was.x === now.x && was.y === now.y)) return
  const name = ws.store.screens().find((screen) => screen === ws.name || screen === path.basename(ws.name)) ?? ws.name
  const overlaps = async (pkg: GuiPackage) => (await lintBoard(pkg)).filter((issue) => issue.code === 'board-overlap').map((issue) => issue.message)
  const before = new Set(await overlaps(ws.store.board()))
  const added = (await overlaps(ws.store.board({ [name]: next }))).filter((message) => !before.has(message))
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
  if (nextLibrary !== undefined && ws.library) {
    // The library before its first edit, for diff (one for every screen).
    const libraryBase = path.join(ws.dir, '.gx', LIBRARY_BASE)
    if (!existsSync(libraryBase)) writeFileSync(libraryBase, ws.library.markup)
    // Undone with the screen's step (see undo).
    writeFileSync(path.join(history, `${nextStep}-${stateName(ws)}${LIBRARY_STEP}`), ws.library.markup)
    writeAtomic(path.join(ws.dir, LIBRARY_FILE), nextLibrary)
    ws.library.markup = nextLibrary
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
    writeAtomic(path.join(ws.dir, LIBRARY_FILE), readFileSync(libraryStep, 'utf8'))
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
