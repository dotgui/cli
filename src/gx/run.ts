// The fine-grained commands: look at and edit a design in small steps, so an
// agent never has to read or rewrite the whole file. Ported from Popover's gx
// (tools/gx/main.ts). `gui` runs them flat (`gui outline app.gui`); main.ts
// builds the same runner as `gx` for Popover's design agent.
import './dom'
import { readFileSync } from 'node:fs'
import { diffHunks, diffLines } from '@dotgui/kit/diff'
import { CMD } from './name'
import { baseLibrary, baseMarkup, checkBoard, compactMarkup, fail, GxError, isDesignPath, loadDesign, openScreen, otherScreens, parse, save, undo, type Workspace } from './doc'
import { runOp, type Op } from './edit'
import { specCommand } from './spec'
import { contextCommand } from './context'
import { describeSnapshots, gitDiffCommand } from './changes'
import {
  componentsCommand,
  findCommand,
  hardcodedCommand,
  inspectCommand,
  mapCommand,
  screensCommand,
  outlineCommand,
  refsCommand,
  showCommand,
  stylesCommand,
  tokensCommand,
} from './read'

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
          ${g} context${design} "<request>" [--target <handle>]   what one edit needs, in one answer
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
check     ${g} lint${design}                     lint the screen against its library, and the board (overlap, half x/y) with several screens
          ${g} diff${design}                     what changed since the first edit (a folder) or since git HEAD (a zipped .gui); --raw for lines
          ${g} diff${design} <git ref>           what changed since a commit: "Card: radius 8→12", "new screen: Settings" (--raw for lines)
          ${g} undo${design}                     put back the last edit (folders only; a zipped .gui's history is git)
format    ${g} spec [tag|attribute]        the element reference, one tag or attribute at a time
Markup and json can come on stdin instead ('-'). Edits that add lint errors aren't written (--force writes anyway).
${g === 'gx' ? '' : 'A zipped .gui is repacked after an edit and its preview.webp redrawn; --no-preview skips the redraw.\n'}Add --lib to find to search the library (only its tokens' values can change, with ${g} token). --limit N shows more results.`
}

interface Args {
  positional: string[]
  flags: Map<string, string | true>
}

const VALUE_FLAGS = new Set(['depth', 'limit', 'type', 'at', 'after', 'before', 'in', 'file', 'screen', 'name', 'also', 'target'])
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
      return { op: 'delete', targets: args.positional.length ? args.positional : fail(`usage: ${CMD} delete <target>…`) }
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

/**
 * An op as written in `apply` JSON, with the forms agents reach for read the
 * same way: "target" where "targets" is expected (a string or a list), and the reverse.
 */
function normalizeOp(raw: Record<string, unknown>): Op {
  const op = { ...raw }
  const list = (value: unknown) => (Array.isArray(value) ? value : typeof value === 'string' ? [value] : undefined)
  if (['delete', 'duplicate', 'wrap'].includes(String(op.op))) op.targets ??= list(op.target)
  else if (op.target === undefined && Array.isArray(op.targets) && op.targets.length === 1) op.target = op.targets[0]
  if (op.op === 'set' && !op.attrs) fail('set needs "attrs": {"key": "value"}')
  if (['delete', 'duplicate', 'wrap'].includes(String(op.op)) && !list(op.targets)?.length) fail(`${op.op} needs "targets": ["3.1", …]`)
  if (['set', 'text', 'replace', 'move', 'unwrap'].includes(String(op.op)) && typeof op.target !== 'string') fail(`${op.op} needs "target": "3.1"`)
  return op as Op
}

async function applyOps(ws: Workspace, ops: Op[], force: boolean): Promise<string[]> {
  const lines = ops.map((raw, index) => {
    try {
      return runOp(ws, normalizeOp(raw as unknown as Record<string, unknown>))
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      fail(`${ops.length > 1 ? `op ${index + 1} (${raw.op}): ` : ''}${message}${ops.length > 1 ? '\nnothing was written' : ''}`)
    }
  })
  if (!force) await checkBoard(ws)
  save(ws, { force })
  const note = await ws.store.flush()
  // Said outright, so the agent doesn't spend a turn on lint or diff.
  return [...lines, `${force ? 'saved (not lint-checked: --force)' : 'saved; lint-checked, no new errors'}${note ? ` · ${note}` : ''}`]
}

export function prettyDocument(markup: string): string {
  const doc = parse(markup)
  return doc ? compactMarkup(doc.documentElement, { full: true }) : markup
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
  const [command, ...rest] = argv
  if (!command || command === 'help' || command === '--help' || command === '-h') return [help()]
  if (rest.includes('--help') || rest.includes('-h')) return [help()]
  if (command === 'spec') return specCommand(rest[0])
  const args = parseArgs(rest)
  // The design comes first when it's named: app.gui, a folder, a .guix.
  const target = args.positional.length && isDesignPath(args.positional[0]) ? args.positional.shift() : undefined
  const screen = flag(args, 'screen')
  if (screen === 'all' && command !== 'find') fail(`--screen all works with ${CMD} find; pick one screen for the others`)
  const limit = numberFlag(args, 'limit')
  const options = { file: flag(args, 'file'), screen: screen === 'all' ? undefined : screen, noPreview: args.flags.has('no-preview') }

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
  switch (command) {
    case 'context':
      return contextCommand(ws, need(a, 'context "<request>" [--target <handle>]'), flag(args, 'target'))
    case 'screens':
      return screensCommand(ws)
    case 'map':
      return mapCommand(ws)
    case 'outline':
      return outlineCommand(ws, a, { depth: numberFlag(args, 'depth'), all: args.flags.has('all'), limit })
    case 'find': {
      const text = flag(args, 'text')
      const value = flag(args, 'value')
      const query = text ?? value ?? need(a, "find '<selector>' | -t text | -v value")
      const findOptions = { text: text !== undefined, value: value !== undefined, library: args.flags.has('lib'), limit: limit ?? (screen === 'all' ? 8 : undefined) }
      if (screen !== 'all') return findCommand(ws, query, findOptions)
      // Every screen, the open one first, each under its file name.
      const screens = [ws, ...otherScreens(ws).map((file) => openScreen(ws, file))]
      return screens.flatMap((each) => [`${each.name}:`, ...findCommand(each, query, findOptions).map((line) => `  ${line}`)])
    }
    case 'show':
      return showCommand(ws, need(a, 'show <handle>'), { depth: numberFlag(args, 'depth'), full: args.flags.has('full') })
    case 'inspect':
      return inspectCommand(ws, need(a, 'inspect <handle>'))
    case 'refs':
      return refsCommand(ws, need(a, 'refs <name>'), { limit })
    case 'tokens':
      return tokensCommand(ws, a, { type: flag(args, 'type'), limit })
    case 'styles':
      return stylesCommand(ws, a, { limit })
    case 'components':
      return componentsCommand(ws, a, { limit })
    case 'hardcoded':
      return hardcodedCommand(ws, { limit })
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
      return applyOps(ws, ops as Op[], args.flags.has('force'))
    }
    default: {
      const op = opFor(command, args)
      if (!op) fail(`unknown command ${command}; see ${CMD} help`)
      return applyOps(ws, [op], args.flags.has('force'))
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
