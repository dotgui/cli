// The fine-grained commands: look at and edit a design in small steps, so an
// agent never has to read or rewrite the whole file. The commands are
// @dotgui/kit's (query, edit, diff); this file reads the arguments, opens the
// design (doc.ts) and prints the answers. `gui` runs them flat (`gui outline
// app.gui`); main.ts builds the same runner as `gx`.
import './dom'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import path from 'node:path'
import { CMD } from './name'
import { baseLibrary, baseMarkup, checkBoard, fail, GxError, isDesignPath, loadDesign, openScreen, otherScreens, save, undo, type Workspace } from './doc'
import { runOps, type Op } from '@dotgui/kit/query'
import { diffHunks, diffLines } from '@dotgui/kit/diff'
import {
  componentsAcross,
  componentsCommand,
  contextCommand,
  coverage,
  refsAcross,
  screensOf,
  tokensAcross,
  type Workspace as KitWorkspace,
  describeSnapshots,
  findCommand,
  findScreen,
  inStyleOf,
  layoutRoot,
  parse,
  hardcodedCommand,
  inspectCommand,
  mapCommand,
  outlineCommand,
  prettyDocument,
  refsCommand,
  screensCommand,
  showCommand,
  stylesCommand,
  tokensCommand,
} from '@dotgui/kit/query'
import { addedIssues, describe as describeLayer, lint, pendingSave, type Filters, type Pattern } from '@dotgui/kit/query'
import { audit, auditCheck, auditText, AUDIT_CATEGORIES, similar, similarText, values, valuesText, designMap, flows, flowsText, resolve, resolveText, landmarks, landmarksText, type AuditCategory, type ValuesPart } from '@dotgui/kit/analyze'
import { specCommand } from './spec'
import { checkpoint, checkpoints, diffSince, restore } from './checkpoints'
import agentReference from './agent-reference.md' with { type: 'text' }
import { gitDiffCommand } from './changes'
import { commit, runScript, queryFor } from './script'
import type { PropType, Query, VariantLooks } from '@dotgui/kit/query'
import { lintMarkup } from '@dotgui/kit/lint'

export function help(): string {
  const g = CMD
  const design = g === 'gx' ? '' : ' [design]'
  return `${g}: look at and edit a design in small steps (handles like 4.0.2 are layer paths)
${g === 'gx' ? '' : `
design    a zipped app.gui, a folder-form .gui, a folder of .guix files, or one .guix; first argument
          left out: the screen in the current folder (the only .guix, --file, or $GX_FILE)
`}
look      ${g} map${design}                    the screen at a glance
          ${g} screens${design}                the design's other screens; any command takes --screen <name> to look at or edit one; find takes --screen all
          ${g} outline${design} [handle] [--depth N] [--all]
          ${g} find${design} '<css selector>'  e.g. 'instance[component=btn]', '[fill="$primary"]'
          ${g} find${design} -t "copy"         text and layer names     -v "#3B82F6"  any attribute value
          ${g} show${design} <handle> [--depth N] [--full]
          ${g} inspect${design} <handle>       values with tokens, styles and props resolved
          ${g} refs${design} <token|component|style>
          ${g} tokens${design} [text] [--type color]  ${g} styles [text]  ${g} components [text]
          ${g} hardcoded${design}              raw colours that could be tokens
          ${g} context${design} "<request>" [--target <handle>] [--all-screens]   what one edit needs, in one answer
edit      ${g} set${design} <target> key=value… (key= removes)   target: handles (4.0.1,4.0.3) or a selector
          ${g} text${design} <target> "copy"
          ${g} replace${design} <handle> '<markup>'
          ${g} insert${design} <parent> [--at N] '<markup>'   ${g} insert --after|--before <handle> '<markup>'
          ${g} delete <target>…   ${g} duplicate <target>…   ${g} move <handle> <parent> [--at N]
          ${g} wrap <target>… [--in col|row|stack]      ${g} unwrap <handle>
          ${g} tokenize <#hex> <token> [--in handle] (adds a new token)  ${g} rename <old> <new>
          ${g} token <name> [value] [axis-value=…]      add a token to this screen, or change one (a library token changes in the library, for every screen)
          ${g} componentize <handle> --name "Card" [--also 3.1,3.2]  make it a component; the copies become instances (differences become props)
          ${g} apply '<json ops>'          several edits at once: [{"op":"set","target":"4.0.1","attrs":{"fill":"$primary"}}, …]
filters   find, set, text, delete (or remove) and duplicate also pick layers by what they are, on this screen or --screen all:
          ${g} set${design} col --name 'Card*' radius=12      ${g} text${design} --name Title "Hi"      ${g} find${design} instance --of button
          --name --text --of (component) --uses ($token or style) --fill --stroke --role; values match exactly, 'Card*' or '/re/'
run       ${g} run${design} "<query>"           several steps at once, with @dotgui/kit/query: $(selector, filters) and chainable changes
          ${g} run${design} "$('instance', { of: 'button' }).set({ radius: 12 })"   query on stdin with -; one save at the end
          the full reference: @dotgui/kit/query's CHEATSHEET.md
check     ${g} lint${design}                     lint the screen against its library, and the board (overlap, half x/y) with several screens
          ${g} diff${design}                     what changed since the first edit (a folder) or since git HEAD (a zipped .gui); --raw for lines
          ${g} diff${design} <git ref>           what changed since a commit: "Card: radius 8→12", "new screen: Settings" (--raw for lines)
          ${g} undo${design}                     put back the last edit (folders only; a zipped .gui's history is git)
format    ${g} spec [tag|attribute]        the element reference, one tag or attribute at a time
Markup, json and queries can come on stdin instead ('-'). Edits that add lint errors aren't written (--force writes anyway);
--dry-run on any edit (and run) says what would change, and what lint would add, without writing.
${g === 'gx' ? '' : 'A zipped .gui is repacked after an edit and its preview.webp redrawn; --no-preview skips the redraw.\n'}Add --lib to find to search the library (only its tokens' values can change, with ${g} token). --limit N shows more results.`
}

interface Args {
  positional: string[]
  flags: Map<string, string | true>
}

const VALUE_FLAGS = new Set(['color', 'prefix', 'bind', 'looks', 'component', 'near', 'title', 'from', 'size', 'since', 'depth', 'limit', 'type', 'at', 'after', 'before', 'in', 'file', 'screen', 'name', 'also', 'target', 'of', 'uses', 'fill', 'stroke', 'role', 'within', 'only', 'min-uses'])
const SHORT_FLAGS: Record<string, string> = { t: 'text', v: 'value', d: 'depth', n: 'limit' }

function parseArgs(argv: string[]): Args {
  const positional: string[] = []
  const flags = new Map<string, string | true>()
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    const long = arg.startsWith('--') ? arg.slice(2) : /^-[a-z]$/.test(arg) ? SHORT_FLAGS[arg.slice(1)] : null
    if (!long) {
      positional.push(arg)
      continue
    }
    const [name, inline] = long.split(/=(.*)/s)
    if (inline !== undefined) flags.set(name, inline)
    else if (VALUE_FLAGS.has(name) || (name === 'text' || name === 'value')) flags.set(name, argv[++index] ?? fail(`--${name} needs a value`))
    else flags.set(name, true)
  }
  return { positional, flags }
}

function flag(args: Args, name: string): string | undefined {
  const value = args.flags.get(name)
  return typeof value === 'string' ? value : undefined
}

function numberFlag(args: Args, name: string): number | undefined {
  const value = flag(args, name)
  if (value === undefined) return undefined
  const number = Number(value)
  if (!Number.isInteger(number) || number < 0) fail(`--${name} takes a whole number`)
  return number
}

function input(value: string | undefined): string {
  if (value !== undefined && value !== '-') return value
  if (process.stdin.isTTY) fail('give the markup as an argument, or on stdin')
  return readFileSync(0, 'utf8')
}

function pairs(list: string[]): Record<string, string | null> {
  const attrs: Record<string, string | null> = {}
  for (const pair of list) {
    const eq = pair.indexOf('=')
    if (eq <= 0) fail(`expected key=value, got ${pair}`)
    attrs[pair.slice(0, eq)] = pair.slice(eq + 1) || null
  }
  return attrs
}

function need(value: string | undefined, usage: string): string {
  return value ?? fail(`usage: ${CMD} ${usage}`)
}

function opFor(command: string, args: Args): Op | null {
  const [a, b, ...rest] = args.positional
  switch (command) {
    case 'set':
      return { op: 'set', target: need(a, 'set <target> key=value…'), attrs: pairs([b, ...rest].filter((item) => item !== undefined)) }
    case 'text':
      return { op: 'text', target: need(a, 'text <target> "copy"'), value: need(b, 'text <target> "copy"') }
    case 'replace':
      return { op: 'replace', target: need(a, "replace <handle> '<markup>'"), markup: input(b) }
    case 'insert': {
      const after = flag(args, 'after')
      const before = flag(args, 'before')
      if (after || before) return { op: 'insert', after, before, markup: input(a) }
      return { op: 'insert', parent: need(a, "insert <parent> [--at N] '<markup>'"), at: numberFlag(args, 'at'), markup: input(b) }
    }
    case 'delete':
      return { op: 'delete', targets: args.positional.length ? args.positional : fail(`usage: ${CMD} delete <target>…`), force: args.flags.has('force') }
    case 'duplicate':
      return { op: 'duplicate', targets: args.positional.length ? args.positional : fail(`usage: ${CMD} duplicate <target>…`) }
    case 'move':
      return { op: 'move', target: need(a, 'move <handle> <parent> [--at N]'), parent: need(b, 'move <handle> <parent> [--at N]'), at: numberFlag(args, 'at') }
    case 'wrap': {
      const tag = flag(args, 'in') ?? 'col'
      if (!['col', 'row', 'stack'].includes(tag)) fail('--in takes col, row or stack')
      return { op: 'wrap', targets: args.positional.length ? args.positional : fail(`usage: ${CMD} wrap <target>… [--in col|row|stack]`), in: tag as 'col' }
    }
    case 'unwrap':
      return { op: 'unwrap', target: need(a, 'unwrap <handle>') }
    case 'tokenize':
      return { op: 'tokenize', from: need(a, 'tokenize <#hex> <token>'), to: need(b, 'tokenize <#hex> <token>'), within: flag(args, 'in') }
    case 'componentize':
      return { op: 'componentize', target: need(a, 'componentize <handle> --name "Card" [--also 3.1,3.2]'), name: flag(args, 'name') ?? '', also: flag(args, 'also')?.split(',') }
    case 'rename':
      return { op: 'rename', from: need(a, 'rename <old> <new>'), to: need(b, 'rename <old> <new>') }
    case 'token': {
      const name = need(a, 'token <name> [value] [axis-value=…]')
      const values = [b, ...rest].filter((item): item is string => item !== undefined)
      const plain = values.filter((item) => !/^[a-z][a-z0-9]*-[a-z0-9-]+=/.test(item))
      const modes = pairs(values.filter((item) => !plain.includes(item)))
      const type = flag(args, 'type')
      if (type && !['color', 'number', 'string'].includes(type)) fail('--type takes color, number or string')
      return { op: 'token', name, value: plain[0], type: type as 'color' | undefined, modes: modes as Record<string, string> }
    }
    default:
      return null
  }
}

async function applyOps(ws: Workspace, ops: Op[], force: boolean, dryRun = false): Promise<string[]> {
  const lines = runOps(ws, ops)
  if (dryRun) return dryRunLines(ws, lines)
  if (!force) await checkBoard(ws)
  save(ws, { force })
  const note = await ws.store.flush()
  // Said outright, so the agent doesn't spend a turn on lint or diff.
  return [...lines, `${force ? 'saved (not lint-checked: --force)' : 'saved; lint-checked, no new errors'}${note ? ` · ${note}` : ''}`]
}

/** Every command, and whether it can change the design (a host allows the rest without asking). */
const COMMANDS: Array<[string, boolean]> = [
  ['map', false], ['screens', false], ['outline', false], ['find', false], ['show', false], ['inspect', false], ['refs', false],
  ['tokens', false], ['styles', false], ['components', false], ['hardcoded', false], ['context', false], ['spec', false],
  ['audit', false], ['similar', false], ['values', false], ['landmarks', false], ['flows', false], ['diff', false],
  ['checkpoints', false], ['commands', false], ['reference', false], ['read', false], ['info', false], ['lint', false],
  ['render', false], ['open', false],
  ['set', true], ['text', true], ['replace', true], ['insert', true], ['delete', true], ['remove', true], ['duplicate', true],
  ['move', true], ['wrap', true], ['unwrap', true], ['tokenize', true], ['rename', true], ['token', true], ['componentize', true],
  ['apply', true], ['run', true], ['promote', true], ['swap', true], ['screen', true], ['undo', true], ['restore', true],
  ['checkpoint', true], ['write', true], ['add', true], ['rm', true], ['set-preview', true], ['pack', true], ['unpack', true],
  ['setup', true], ['skill', true],
]

function commandsList(argv: string[]): string[] {
  if (argv.includes('--json')) return [JSON.stringify(COMMANDS.map(([name, writes]) => ({ name, writes })))]
  if (argv.includes('--read-only')) return COMMANDS.filter(([, writes]) => !writes).map(([name]) => name)
  if (argv.includes('--writes')) return COMMANDS.filter(([, writes]) => writes).map(([name]) => name)
  return [
    `read   ${COMMANDS.filter(([, writes]) => !writes).map(([name]) => name).join(' ')}`,
    `write  ${COMMANDS.filter(([, writes]) => writes).map(([name]) => name).join(' ')}`,
    'lint --fix and render -o write too: lint --fix the design, render an image file. --read-only, --writes or --json for one list.',
  ]
}

/** A screen's file name: `checkout` → `checkout.guix`; letters, digits, dots, dashes and underscores only. */
function screenFile(name: string): string {
  const file = name.endsWith('.guix') ? name : `${name}.guix`
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.guix$/.test(file)) fail(`"${name}" can't be a screen's file name: use letters, digits, dots, dashes or underscores`)
  if (file === 'library.guix') fail('library.guix is the library, not a screen')
  return file
}

/** The markup without the root's board place (x/y), so a copy doesn't sit on the original. */
function unplaced(markup: string): string {
  const doc = parse(markup) ?? fail('that screen does not parse')
  const root = layoutRoot(doc)
  if (!root || (!root.hasAttribute('x') && !root.hasAttribute('y'))) return markup
  root.removeAttribute('x')
  root.removeAttribute('y')
  return inStyleOf(markup, doc)
}

function retitled(markup: string, title: string | undefined): string {
  if (title === undefined) return markup
  const doc = parse(markup) ?? fail('that screen does not parse')
  doc.documentElement.setAttribute('name', title)
  return inStyleOf(markup, doc)
}

/**
 * `gui screen add|duplicate|rename|delete`: screens as files, so an agent never
 * assembles one by hand. A new screen is lint-checked against the library.
 */
async function screenCommand(ws: Workspace, args: Args): Promise<string[]> {
  const [action, first, second] = args.positional
  const store = ws.store
  const find = (query: string | undefined, usage: string) => findScreen(store, null, need(query, usage))
  const lintNew = (name: string, markup: string) => {
    const errors = lintMarkup(markup, { library: ws.library?.markup }).errors
    if (errors.length) fail(`not written: ${name} would have ${errors.length} lint error${errors.length === 1 ? '' : 's'}\n${errors.slice(0, 6).map((issue) => `  ${issue.message}`).join('\n')}`)
  }
  let line: string
  switch (action) {
    case 'add': {
      const name = screenFile(need(first, 'screen add <name> [--from <screen>] [--size 390x844] [--title "Name"]'))
      const title = flag(args, 'title') ?? name.replace(/^\d+[-_]/, '').replace(/\.guix$/, '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
      let markup: string
      const from = flag(args, 'from')
      if (from) {
        markup = retitled(unplaced(store.markupOf(findScreen(store, null, from))), title)
      } else {
        // A blank screen like the open one: its version, platform, width, height and background.
        const root = layoutRoot(ws.doc)
        const size = flag(args, 'size')?.match(/^(\d+)x(\d+)$/)
        if (flag(args, 'size') && !size) fail('--size looks like 390x844')
        const w = size?.[1] ?? root?.getAttribute('w') ?? '390'
        const h = size?.[2] ?? root?.getAttribute('h')
        // Its background too, unless that's a token only the open screen declares.
        const ownFill = root?.getAttribute('fill')
        const token = ownFill?.match(/^\$([A-Za-z_][\w-]*)$/)?.[1]
        const fill = token && !new RegExp(`<(color|number|string)\\b[^>]*\\bname="${token}"`).test(ws.library?.markup ?? '') ? undefined : ownFill
        const gui = ws.doc.documentElement
        const platform = gui.getAttribute('platform')
        markup = `<gui version="${gui.getAttribute('version') ?? '0.4.5'}" name="${title.replace(/"/g, '&quot;')}"${platform ? ` platform="${platform}"` : ''}>\n  <col w="${w}"${h ? ` h="${h}"` : ''}${fill ? ` fill="${fill}"` : ''} p="16" gap="16">\n    <text name="Title" value="${title.replace(/"/g, '&quot;')}" font-size="24" font-weight="700" />\n  </col>\n</gui>\n`
      }
      lintNew(name, markup)
      store.addScreen(name, markup)
      line = `added screen ${name} "${title}"${from ? ` from ${from}` : ''}`
      break
    }
    case 'duplicate': {
      const source = find(first, 'screen duplicate <screen> <new name> [--title "Name"]')
      const name = screenFile(need(second, 'screen duplicate <screen> <new name>'))
      const markup = retitled(unplaced(store.markupOf(source)), flag(args, 'title'))
      lintNew(name, markup)
      store.addScreen(name, markup)
      line = `duplicated ${source} → ${name}`
      break
    }
    case 'rename': {
      const source = find(first, 'screen rename <screen> <new name> [--title "Name"]')
      const name = screenFile(need(second, 'screen rename <screen> <new name>'))
      if (name !== source) store.renameScreen(source, name)
      const title = flag(args, 'title')
      if (title !== undefined) store.replace(name, retitled(store.markupOf(name), title))
      line = `renamed ${source} → ${name}${title !== undefined ? ` "${title}"` : ''}`
      break
    }
    case 'delete': {
      const source = find(first, 'screen delete <screen>')
      if (store.screens().length === 1) fail(`${source} is the design's only screen`)
      store.removeScreen(source)
      line = `deleted screen ${source}; ${CMD} audit --only components checks nothing used a component it declared`
      break
    }
    default:
      fail(`usage: ${CMD} screen add|duplicate|rename|delete …`)
  }
  const note = await store.flush()
  return [line, `saved${note ? ` · ${note}` : ''}`]
}

/**
 * What a design-system edit acts on: a group from `gui similar` (repeat:<id>,
 * every copy on every screen), or a selector, handle and filters as the
 * simple commands take them.
 */
function selectionFor(ws: Workspace, $: Query, target: string | undefined, filters: Filters): { selection: ReturnType<Query>; left: string[] } {
  if (target?.startsWith('repeat:')) {
    const group = similar(ws).groups.find((item) => item.id === target) ?? fail(`no ${target}; ${CMD} similar lists the groups`)
    // Only the copies built the same: componentize and swap need one structure. Near copies are named, not skipped silently.
    const exact = group.uses.filter((use) => use.exact !== false)
    const multi = group.screens.length > 1
    const left = group.uses.filter((use) => use.exact === false).map((use) => (multi ? `${use.screen} ${use.handle}` : use.handle))
    const [first, ...rest] = exact.map((use) => $.screen(use.screen)(use.handle))
    return { selection: rest.reduce((all, one) => all.add(one), first), left }
  }
  return { selection: $(target, filters), left: [] }
}

/** The line for near copies an edit left as they are. */
function leftOut(left: string[]): string[] {
  if (!left.length) return []
  return [`left as they are: ${left.length} near cop${left.length === 1 ? 'y' : 'ies'} (${left.slice(0, 6).join(', ')}${left.length > 6 ? ', …' : ''}): their optional layers differ; ${CMD} similar shows how`]
}

/**
 * `gui audit`: every screen, every category (or --only), findings with ids.
 * `--check [ids]` says which remain, and fails while any does (with no ids:
 * while any error-level finding does).
 */
function auditCommand(ws: Workspace, args: Args, limit: number | undefined): string[] {
  const only = flag(args, 'only')?.split(',').map((item) => item.trim()) as AuditCategory[] | undefined
  for (const category of only ?? []) if (!AUDIT_CATEGORIES.includes(category)) fail(`unknown category "${category}"; categories: ${AUDIT_CATEGORIES.join(', ')}`)
  const minUses = numberFlag(args, 'min-uses')
  // --screen <name>: that screen's adherence (findings on it; the rest of the design still informs them).
  const one = flag(args, 'screen') ?? flag(args, 'within')
  const screens = one && one !== 'all' ? [ws.store.screens().find((name) => name === ws.name || name === ws.name.split('/').pop()) ?? ws.name] : undefined
  const result = audit(ws, { only, minUses, screens })
  if (args.flags.has('check')) {
    const { remaining, resolved } = auditCheck(result, args.positional)
    const lines = [
      ...resolved.map((id) => `resolved ${id}`),
      ...remaining.map((item) => `remains  ${item.id}  ${item.title}`),
      `covered ${result.covered} of ${result.total} screens · ${remaining.length ? `${remaining.length} remain` : 'nothing remains'}`,
    ]
    if (remaining.length) fail(lines.join('\n'))
    return lines
  }
  if (args.flags.has('json')) return [JSON.stringify(result)]
  return auditText(result, { limit })
}

/** What the ops would change, and what lint would add, without writing. */
function dryRunLines(ws: Workspace, lines: string[]): string[] {
  const pending = pendingSave(ws, { force: true })
  if (!pending) return [...lines, 'would change nothing', 'dry run: nothing written']
  const library = ws.library?.markup
  const diff = describeSnapshots(
    { screens: { [ws.name]: ws.markup }, library: pending.nextLibrary !== undefined ? library : undefined },
    { screens: { [ws.name]: pending.next }, library: pending.nextLibrary },
  )
  const issues = addedIssues(lint(ws, ws.markup).issues, lintNext(ws, pending.next, pending.nextLibrary).issues)
    .map((issue) => `  ${issue.level} ${issue.where ? `${issue.where}: ` : ''}${issue.message}`)
  return [
    ...lines,
    'would change:', ...diff.map((line) => `  ${line}`),
    ...(issues.length ? ['lint would add:', ...issues] : ['lint: no new issues']),
    'dry run: nothing written',
  ]
}

function lintNext(ws: Workspace, next: string, nextLibrary?: string) {
  return lint({ ...ws, library: nextLibrary !== undefined ? { markup: nextLibrary, doc: ws.library!.doc } : ws.library }, next)
}

// ── Filters on the simple commands ──
// `gui set app.gui col --name 'Card*' radius=12`: with a filter (or --screen
// all), find/set/text/delete/duplicate select through @dotgui/kit/query, the
// same engine as `gui run`. Without one, they work exactly as before.

const FILTER_FLAGS = ['name', 'of', 'uses', 'fill', 'stroke', 'role'] as const
const EVERY_SCREEN_COMMANDS = new Set(['find', 'map', 'outline', 'tokens', 'styles', 'components', 'refs', 'hardcoded'])

/** A look on every screen: each under its name (left out when `empty` says so), then the coverage line. */
function blocks(ws: Workspace, look: (each: KitWorkspace) => string[], empty?: (lines: string[]) => boolean): string[] {
  const screens = screensOf(ws)
  const out: string[] = []
  const none: string[] = []
  for (const each of screens) {
    const lines = look(each)
    if (empty?.(lines)) {
      none.push(each.name)
      continue
    }
    out.push(`${each.name}:`, ...lines.map((line) => `  ${line}`))
  }
  return [...out, `${coverage(screens.length, screens.length)}${none.length ? ` (nothing on ${none.join(', ')})` : ''}`]
}
const FILTERED_COMMANDS = new Set(['find', 'set', 'text', 'delete', 'duplicate', 'props', 'variant'])
const PAIR = /^[A-Za-z_][\w-]*=/

/** A flag's value as a pattern: '/re/i' is a regex; anything else matches as written ('Card*' wildcards). */
function pattern(value: string): Pattern {
  const regex = value.match(/^\/(.+)\/([a-z]*)$/)
  return regex ? new RegExp(regex[1], regex[2]) : value
}

/** The filters given as flags, or null when there are none. `--text` alone on find is find's own text search. */
function filtersOf(command: string, args: Args): Filters | null {
  const filters: Filters = {}
  for (const key of FILTER_FLAGS) {
    const value = flag(args, key)
    if (value !== undefined) filters[key] = pattern(value)
  }
  const text = flag(args, 'text')
  if (text !== undefined && (command !== 'find' || Object.keys(filters).length || args.positional.length)) filters.text = pattern(text)
  return Object.keys(filters).length ? filters : null
}

async function filtered(ws: Workspace, command: string, args: Args, filters: Filters, limit: number | undefined): Promise<string[]> {
  const { $, home } = queryFor(ws)
  const [a, b] = args.positional
  // --component <id>: inside that component's body (or variant), wherever it's declared.
  const inside = flag(args, 'component')
  const pick = (selector: string | undefined, given: Filters) => {
    if (!inside) return $(selector, given)
    const { screen: _screen, within: _within, ...rest } = given
    return $.component(inside).find(selector, rest)
  }
  switch (command) {
    case 'find': {
      const found = pick(a, filters)
      if (args.flags.has('json')) return [JSON.stringify(found.info())]
      const handles = found.handles()
      const layers = found.toArray()
      // How many, and on how many screens, when the search covered more than one.
      const screens = new Set(found.info().map((layer) => layer.screen))
      const total = filters.screen === 'all' || filters.within === 'all' ? screensOf(ws).length : 1
      const summary = `${layers.length} match${layers.length === 1 ? '' : 'es'}${total > 1 ? ` on ${screens.size} of ${total} screens` : ''}`
      if (args.flags.has('count')) return [summary]
      if (!layers.length) return [`no matches for ${a ?? 'any'}${Object.keys(filters).length ? ` with ${Object.keys(filters).map((key) => `--${key}`).join(' ')}` : ''}`]
      const max = limit ?? 20
      return [
        ...(total > 1 ? [summary] : []),
        ...layers.slice(0, max).map((el, index) => `${handles[index]} ${describeLayer(el)}`),
        ...(layers.length > max ? [`… +${layers.length - max} more; narrow the query, or pass --limit`] : []),
      ]
    }
    case 'set': {
      // The selector is optional: `gui set app.gui --name Title fill='$ink'`.
      const selector = a !== undefined && !PAIR.test(a) ? a : undefined
      pick(selector, filters).set(pairs(args.positional.slice(selector === undefined ? 0 : 1)))
      break
    }
    case 'text': {
      const [selector, value] = b === undefined ? [undefined, a] : [a, b]
      pick(selector, filters).text(value ?? fail(`usage: ${CMD} text <design> [selector] --name … "copy"`))
      break
    }
    case 'delete':
      pick(a, filters).remove()
      break
    case 'duplicate':
      pick(a, filters).duplicate()
      break
    // An instance's props by name, and its variant by option.
    case 'props': {
      const selector = a !== undefined && !PAIR.test(a) ? a : undefined
      pick(selector ?? 'instance', filters).props(pairs(args.positional.slice(selector === undefined ? 0 : 1)))
      break
    }
    case 'variant': {
      const selector = a !== undefined && !PAIR.test(a) ? a : undefined
      const values = pairs(args.positional.slice(selector === undefined ? 0 : 1))
      pick(selector ?? 'instance', filters).variant(Object.fromEntries(Object.entries(values).map(([axis, value]) => [axis, value ?? ''])))
      break
    }
  }
  return commit($, ws, home, { force: args.flags.has('force'), dryRun: args.flags.has('dry-run') })
}

/**
 * `gui icons <design> <svg|folder>… [--color $ink] [--size 24] [--prefix icon-]`:
 * SVGs into assets/icons/ and one library component each (a masked frame,
 * its colour a token and a prop). Re-running updates them in place.
 */
async function iconsCommand(ws: Workspace, args: Args): Promise<string[]> {
  const files = args.positional.flatMap((given) => {
    const abs = path.resolve(process.cwd(), given)
    if (!existsSync(abs)) fail(`no such file or folder: ${given}`)
    return statSync(abs).isDirectory()
      ? readdirSync(abs).filter((name) => name.toLowerCase().endsWith('.svg')).sort().map((name) => path.join(abs, name))
      : [abs]
  })
  if (!files.length) fail(`usage: ${CMD} icons <design> <file.svg or folder>… [--color $ink] [--size 24]`)
  const prefix = flag(args, 'prefix') ?? 'icon-'
  const icons = files.map((file) => {
    const text = readFileSync(file, 'utf8')
    if (!/<svg[\s>]/i.test(text)) fail(`${path.basename(file)} isn't an SVG`)
    // Without a viewBox (or a size) an icon can't be scaled to the slot.
    if (!/\bviewBox\s*=/.test(text) && !(/\bwidth\s*=/.test(text) && /\bheight\s*=/.test(text))) fail(`${path.basename(file)} has no viewBox or width/height; it can't be sized`)
    const slug = path.basename(file, path.extname(file)).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    const src = `assets/icons/${slug}.svg`
    ws.store.addAsset(src, new Uint8Array(readFileSync(file)))
    return { id: `${prefix}${slug}`.replace(/^-+/, ''), src }
  })
  const { $, home } = queryFor(ws)
  const size = numberFlag(args, 'size')
  $.addIcons(icons, { color: flag(args, 'color'), size })
  return commit($, ws, home, { force: args.flags.has('force'), dryRun: args.flags.has('dry-run') })
}

/**
 * `gui prop <component> add <name> --target <selector> [--type T] [--bind attr]`,
 * `gui prop <component> rename <old> <new>`, `gui prop <component> remove <name>`,
 * `gui variants <component> state=default,disabled size=m,l [--looks '<json>']`.
 */
async function componentCommand(ws: Workspace, command: string, args: Args): Promise<string[]> {
  const { $, home } = queryFor(ws)
  const [id, action, first, second] = args.positional
  const component = $.component(need(id, `${command} <design> <component> …`))
  if (command === 'prop') {
    if (action === 'add') {
      const type = flag(args, 'type') as PropType | undefined
      component.addProp(need(first, 'prop <component> add <name> --target <selector>'), flag(args, 'target') ?? fail('add needs --target: the layer inside the component it changes, e.g. --target text or --target "#title"'), { type, bind: flag(args, 'bind') })
    } else if (action === 'rename') component.renameProp(need(first, 'prop <component> rename <old> <new>'), need(second, 'prop <component> rename <old> <new>'))
    else if (action === 'remove') component.removeProp(need(first, 'prop <component> remove <name>'))
    else if (action === undefined || action === 'list') return component.props().map((prop) => `${prop.name}  ${prop.type}${prop.bind ? ` → ${prop.bind}` : ''}${prop.target ? ` on ${prop.target}` : ''}`)
    else fail(`usage: ${CMD} prop <design> <component> [list|add|rename|remove] …`)
  } else {
    const axes: Record<string, string[]> = {}
    for (const pair of args.positional.slice(1)) {
      const [axis, values] = pair.split('=')
      if (!axis || !values) fail(`options look like state=default,disabled (got ${pair})`)
      axes[axis] = values.split(',').map((value) => value.trim()).filter(Boolean)
    }
    let looks: VariantLooks = {}
    const given = flag(args, 'looks')
    if (given) {
      try {
        looks = JSON.parse(given) as VariantLooks
      } catch {
        fail(`--looks is JSON: '{"state=disabled": {"fill": "$grey"}}'`)
      }
    }
    component.variants(axes, looks)
  }
  return commit($, ws, home, { force: args.flags.has('force'), dryRun: args.flags.has('dry-run') })
}

/**
 * A folder's diff: the open screen (and the library, if an edit changed it)
 * against its version before the first edit. A short list of changes like
 * `gui diff <ref>` gives; --raw for gx's line diff.
 */
function editDiff(ws: Workspace, options: { limit?: number; raw?: boolean }): string[] {
  const base = baseMarkup(ws)
  const libraryBase = baseLibrary(ws)
  const library = ws.library?.markup
  const screenChanged = base !== null && base !== ws.markup
  const libraryChanged = libraryBase !== null && libraryBase !== library
  if (!screenChanged && !libraryChanged) return [`no edits yet${CMD === 'gx' ? '' : `; ${CMD} diff <design> HEAD compares with git`}`]
  if (options.raw) {
    const hunks = diffHunks(diffLines(prettyDocument(base ?? ws.markup), prettyDocument(ws.markup)), 1)
    const lines = hunks.flatMap((hunk) => ['@@', ...hunk.lines.map((line) => `${line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '} ${line.text}`)])
    const max = options.limit ?? 80
    return lines.length > max ? [...lines.slice(0, max), `… +${lines.length - max} more lines; pass --limit`] : lines
  }
  const lines = describeSnapshots(
    { screens: { [ws.name]: base ?? ws.markup }, library: libraryBase ?? library },
    { screens: { [ws.name]: ws.markup }, library },
    { pretty: prettyDocument },
  )
  const max = options.limit ?? 40
  return lines.length > max ? [...lines.slice(0, max), `… +${lines.length - max} more; pass --limit, or --raw for the line diff`] : lines
}

/** Runs one command; its answer is a few lines. Throws GxError with a one-line message. */
export async function run(argv: string[]): Promise<string[]> {
  const [given, ...rest] = argv
  // `remove` is query's word for delete.
  const command = given === 'remove' ? 'delete' : given
  if (!command || command === 'help' || command === '--help' || command === '-h') return [help()]
  if (rest.includes('--help') || rest.includes('-h')) return [help()]
  if (command === 'spec') return specCommand(rest[0])
  if (command === 'reference') return [agentReference.trimEnd()]
  if (command === 'commands') return commandsList(rest)
  const args = parseArgs(rest)
  // The design comes first when it's named: app.gui, a folder, a .guix.
  const target = args.positional.length && isDesignPath(args.positional[0]) ? args.positional.shift() : undefined
  // --within is the same as --screen (a screen, or all); a handle means inside that layer.
  const within = flag(args, 'within')
  if (within !== undefined && flag(args, 'screen') !== undefined && within !== flag(args, 'screen')) fail('give --within or --screen, not both (they mean the same)')
  const inside = within !== undefined && /^\d+(\.\d+)*$/.test(within) ? within : undefined
  const screen = inside ? undefined : within ?? flag(args, 'screen')
  let filters = FILTERED_COMMANDS.has(command) || command === 'swap' || command === 'componentize' ? filtersOf(command, args) : null
  // componentize's --name names the component, not the layers.
  if (command === 'componentize' && filters) {
    delete filters.name
    if (!Object.keys(filters).length) filters = null
  }
  // find --count / --json answer through query: -t keeps its "contains" meaning there.
  if (command === 'find' && (args.flags.has('count') || args.flags.has('json'))) {
    if (flag(args, 'value') !== undefined) fail('--count and --json work with a selector and filters, not -v; try --fill, --stroke or a selector like [radius="8"]')
    const text = flag(args, 'text')
    filters = { ...filters, ...(text !== undefined && !filters?.text ? { text: `*${text}*` } : {}) }
  }
  // Every screen: find, or an edit that selects through query.
  if (screen === 'all' && !EVERY_SCREEN_COMMANDS.has(command) && !FILTERED_COMMANDS.has(command) && command !== 'swap' && command !== 'componentize') {
    fail(`--screen all works with find, map, outline, tokens, styles, components, refs, hardcoded, set, text, delete, duplicate, and inside ${CMD} run ({ screen: 'all' }); pick one screen for ${command}`)
  }
  const everyScreen = screen === 'all'
  // A screen named outright (not all): the per-screen answer.
  const oneScreen = screen !== undefined && screen !== 'all'
  const limit = numberFlag(args, 'limit')
  const options = { file: flag(args, 'file'), screen: screen === 'all' ? undefined : screen, noPreview: args.flags.has('no-preview') }

  if (command === 'diff' && flag(args, 'since') !== undefined) return diffSince(loadDesign(target, options), flag(args, 'since')!, { raw: args.flags.has('raw') })
  if (command === 'diff') {
    const ref = args.positional[0]
    if (ref === undefined) {
      const ws = loadDesign(target, options)
      if (ws.store.kind === 'folder') return editDiff(ws, { limit, raw: args.flags.has('raw') })
      return gitDiffCommand(target, 'HEAD', { ...options, raw: args.flags.has('raw'), limit, pretty: prettyDocument })
    }
    return gitDiffCommand(target, ref, { ...options, raw: args.flags.has('raw'), limit, pretty: prettyDocument })
  }

  const ws = loadDesign(target, options)
  const [a] = args.positional
  if (command === 'audit') return auditCommand(ws, args, limit)
  if (command === 'screen') return screenCommand(ws, args)
  if (command === 'checkpoint') return checkpoint(ws, a)
  if (command === 'checkpoints') return checkpoints(ws)
  if (command === 'restore') return restore(ws, need(a, 'restore <design> <checkpoint>'))
  // Filters plus where to look (--within all, or inside a handle).
  const where = (given: Filters | null): Filters => ({ ...given, ...(screen === 'all' ? { screen: 'all' } : {}), ...(inside ? { within: inside } : {}) })
  // Design-system edits through query: promote, swap, componentize a similar group, tokenize --auto.
  if (command === 'promote') {
    const { $, home } = queryFor(ws)
    $.promote(need(a, 'promote <design> <component|$token|style>'))
    return commit($, ws, home, { force: args.flags.has('force'), dryRun: args.flags.has('dry-run') })
  }
  if (command === 'swap') {
    const component = flag(args, 'component') ?? fail(`usage: ${CMD} swap <design> <target> --component <id>   (target: a handle, a selector with filters, or repeat:<id> from ${CMD} similar)`)
    const { $, home } = queryFor(ws)
    const { selection, left } = selectionFor(ws, $, a, where(filters))
    selection.swap(component)
    return [...(await commit($, ws, home, { force: args.flags.has('force'), dryRun: args.flags.has('dry-run') })), ...leftOut(left)]
  }
  if (command === 'componentize' && (a?.startsWith('repeat:') || filters || screen === 'all' || inside)) {
    const { $, home } = queryFor(ws)
    const name = flag(args, 'name') ?? fail('componentize needs --name "Card"')
    const { selection, left } = selectionFor(ws, $, a, where(filters))
    selection.componentize(name)
    return [...(await commit($, ws, home, { force: args.flags.has('force'), dryRun: args.flags.has('dry-run') })), ...leftOut(left)]
  }
  if (command === 'tokenize' && args.flags.has('auto')) {
    const { $, home } = queryFor(ws)
    const near = numberFlag(args, 'near')
    $.autoTokenize({ near })
    return commit($, ws, home, { force: args.flags.has('force'), dryRun: args.flags.has('dry-run') })
  }
  if (command === 'resolve') {
    // Needs as one comma-separated argument, or several.
    const needs = args.positional.join(',').split(',').map((need) => need.trim()).filter(Boolean)
    if (!needs.length) fail(`usage: ${CMD} resolve <design> "header, flight card, primary button"`)
    const result = resolve(ws, needs)
    const home = ws.store.screens().find((name) => name === ws.name || name === ws.name.split('/').pop()) ?? ws.name
    return args.flags.has('json') ? [JSON.stringify(result)] : resolveText(result, home)
  }
  if (command === 'landmarks') return args.flags.has('json') ? [JSON.stringify(landmarks(ws))] : landmarksText(landmarks(ws))
  if (command === 'flows') return args.flags.has('json') ? [JSON.stringify(flows(ws))] : flowsText(flows(ws))
  if (command === 'values') {
    const only = flag(args, 'only')?.split(',').map((item) => item.trim()) as ValuesPart[] | undefined
    for (const part of only ?? []) if (!['colours', 'type', 'spacing'].includes(part)) fail(`unknown part "${part}"; parts: colours, type, spacing`)
    const result = values(ws, { only })
    return args.flags.has('json') ? [JSON.stringify(result)] : valuesText(result, { limit })
  }
  if (command === 'similar') {
    // With a handle: the group of layers like that one.
    const like = a !== undefined ? { screen: ws.store.screens().find((name) => name === ws.name || name === ws.name.split('/').pop()) ?? ws.name, handle: a } : undefined
    const result = similar(ws, { minUses: numberFlag(args, 'min-uses'), like })
    if (args.flags.has('json')) return [JSON.stringify(result)]
    if (like && !result.groups.length) return [`nothing else is built like ${a}`, `covered ${result.covered} of ${result.total} screens`]
    return similarText(result, { limit })
  }
  if (command === 'run') {
    return runScript(ws, input(a), { force: args.flags.has('force'), dryRun: args.flags.has('dry-run') })
  }
  if (command === 'prop' || command === 'variants') return componentCommand(ws, command, args)
  if (command === 'icons') return iconsCommand(ws, args)
  const inComponent = flag(args, 'component') !== undefined && FILTERED_COMMANDS.has(command)
  if (filters || inside || inComponent || command === 'props' || command === 'variant' || (screen === 'all' && FILTERED_COMMANDS.has(command) && command !== 'find')) {
    if (inside && !FILTERED_COMMANDS.has(command)) fail(`--within <handle> works with find, set, text, delete and duplicate`)
    return filtered(ws, command, args, { ...filters, ...(screen === 'all' ? { screen: 'all' } : {}), ...(inside ? { within: inside } : {}) }, limit)
  }
  switch (command) {
    case 'context':
      return contextCommand(ws, need(a, 'context "<request>" [--target <handle>] [--all-screens]'), { target: flag(args, 'target'), allScreens: args.flags.has('all-screens') })
    case 'screens':
      return screensCommand(ws)
    case 'map':
      // --design: the whole design in about 60 lines.
      if (args.flags.has('design')) return designMap(ws)
      return everyScreen ? blocks(ws, (each) => mapCommand(each)) : mapCommand(ws)
    case 'outline':
      if (everyScreen) return blocks(ws, (each) => outlineCommand(each, undefined, { depth: numberFlag(args, 'depth') ?? 2, all: args.flags.has('all'), limit: limit ?? 30 }))
      return outlineCommand(ws, a, { depth: numberFlag(args, 'depth'), all: args.flags.has('all'), limit })
    case 'find': {
      const text = flag(args, 'text')
      const value = flag(args, 'value')
      const query = text ?? value ?? need(a, "find '<selector>' | -t text | -v value")
      const findOptions = { text: text !== undefined, value: value !== undefined, library: args.flags.has('lib'), limit: limit ?? (screen === 'all' ? 8 : undefined) }
      if (screen !== 'all') return findCommand(ws, query, findOptions)
      // Every screen: the ones with matches, under their names, and one line for the rest.
      const screens = screensOf(ws)
      const found = screens.map((each) => ({ name: each.name, lines: findCommand(each, query, findOptions) }))
      const hits = found.filter(({ lines }) => !lines[0]?.startsWith('no matches'))
      const counted = (lines: string[]) => lines.reduce((sum, line) => sum + (line.startsWith('…') ? Number(line.match(/\+(\d+)/)?.[1] ?? 0) : 1), 0)
      const total = hits.reduce((sum, { lines }) => sum + counted(lines), 0)
      const none = found.filter((item) => !hits.includes(item)).map(({ name }) => name)
      return [
        `${total} match${total === 1 ? '' : 'es'} on ${hits.length} of ${screens.length} screens${none.length ? ` (none on ${none.join(', ')})` : ''}`,
        ...hits.flatMap(({ name, lines }) => [`${name}:`, ...lines.map((line) => `  ${line}`)]),
      ]
    }
    case 'show':
      return showCommand(ws, need(a, 'show <handle>'), { depth: numberFlag(args, 'depth'), full: args.flags.has('full') })
    case 'inspect':
      return inspectCommand(ws, need(a, 'inspect <handle>'))
    // components and refs cover every screen unless one is named; tokens, styles and hardcoded with --screen all.
    case 'refs':
      return oneScreen ? refsCommand(ws, need(a, 'refs <name>'), { limit }) : refsAcross(ws, need(a, 'refs <name>'), { limit })
    case 'tokens':
      return everyScreen ? tokensAcross(ws, a, { type: flag(args, 'type'), limit }) : tokensCommand(ws, a, { type: flag(args, 'type'), limit })
    case 'styles':
      return everyScreen ? blocks(ws, (each) => stylesCommand(each, a, { limit }), (lines) => Boolean(lines[0]?.startsWith('no styles'))) : stylesCommand(ws, a, { limit })
    case 'components':
      return oneScreen ? componentsCommand(ws, a, { limit }) : componentsAcross(ws, a, { limit })
    case 'hardcoded':
      return everyScreen ? blocks(ws, (each) => hardcodedCommand(each, { limit }), (lines) => lines.length === 1 && /^no /.test(lines[0])) : hardcodedCommand(ws, { limit })
    case 'undo':
      return [undo(ws) ? 'undid the last edit' : 'nothing to undo']
    case 'apply': {
      let ops: unknown
      try {
        ops = JSON.parse(input(a))
      } catch {
        fail('apply takes a JSON array of ops')
      }
      if (!Array.isArray(ops) || !ops.every((op) => typeof op?.op === 'string')) fail('apply takes a JSON array of ops, each with an "op"')
      return applyOps(ws, ops as Op[], args.flags.has('force'), args.flags.has('dry-run'))
    }
    default: {
      const op = opFor(command, args)
      if (!op) fail(`unknown command ${command}; see ${CMD} help`)
      return applyOps(ws, [op], args.flags.has('force'), args.flags.has('dry-run'))
    }
  }
}

/** Runs a command and prints it: the answer on stdout, or one line on stderr (never a stack trace: the agent reads it and tries again). */
export async function main(argv: string[]): Promise<void> {
  try {
    process.stdout.write(`${(await run(argv)).join('\n')}\n`)
  } catch (error) {
    const message = error instanceof GxError ? error.message : `unexpected error: ${error instanceof Error ? error.message : String(error)}`
    process.stderr.write(`${CMD}: ${message}\n`)
    process.exitCode = 1
  }
}
