// The board (RFC-0058): where each screen of a package sits. gui lint reports
// overlap, half positions and x/y on the library; gui diff says a screen
// "moved"; an edit never writes an overlap.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pack, unpack } from '@dotgui/kit/package'

const CLI = path.join(import.meta.dir, '..', 'src', 'cli.ts')
const ROOT = mkdtempSync(path.join(tmpdir(), 'gui-board-'))
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

interface Result { out: string; err: string; code: number }

function gui(args: string[], cwd = ROOT): Result {
  const proc = Bun.spawnSync(['bun', 'run', CLI, ...args], { cwd, env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' }, stdin: 'ignore' })
  return { out: proc.stdout.toString(), err: proc.stderr.toString(), code: proc.exitCode ?? 0 }
}

function ok(args: string[], cwd?: string): string {
  const result = gui(args, cwd)
  if (result.code !== 0) throw new Error(`gui ${args.join(' ')} failed (${result.code}):\n${result.err}${result.out}`)
  return result.out
}

/** A screen 390×844; `at` is the root's x/y as written ("" for none). */
const screen = (name: string, at = '') =>
  `<gui version="0.4.4" name="${name}">\n  <frame${at ? ` ${at}` : ''} w="390" h="844" fill="#FFFFFF">\n    <text value="${name}" fill="#111827" />\n  </frame>\n</gui>\n`

const LIBRARY = '<gui version="0.4.4" name="Library">\n  <tokens>\n    <color name="ink" value="#111827" />\n  </tokens>\n</gui>\n'

let counter = 0

/** A folder-form .gui with these screens (file → markup). */
function folder(screens: Record<string, string>, library?: string): string {
  counter += 1
  const dir = path.join(ROOT, `board-${counter}.gui`)
  mkdirSync(dir, { recursive: true })
  for (const [file, markup] of Object.entries(screens)) writeFileSync(path.join(dir, file), markup)
  if (library) writeFileSync(path.join(dir, 'library.guix'), library)
  return dir
}

function zip(screens: Record<string, string>): string {
  counter += 1
  const file = path.join(ROOT, `board-${counter}.gui`)
  const names = Object.keys(screens).sort()
  writeFileSync(file, pack({ xml: screens[names[0]], documents: screens, primary: names[0], assets: {} }))
  return file
}

describe('gui lint: the board', () => {
  test('unplaced screens and a valid board are clean', () => {
    expect(ok(['lint', folder({ 'a.guix': screen('Welcome'), 'b.guix': screen('Sign up') })])).toContain('a.guix: lint clean · board clean')
    // Touching edges is fine.
    expect(ok(['lint', folder({ 'a.guix': screen('Welcome', 'x="0" y="0"'), 'b.guix': screen('Sign up', 'x="390" y="0"') })])).toContain('lint clean')
  })

  test('overlapping screens are an error, against the later one', () => {
    const design = folder({ 'a.guix': screen('Welcome', 'x="0" y="0"'), 'b.guix': screen('Sign up', 'x="200" y="0"') })
    const result = gui(['lint', design])
    expect(result.code).toBe(1)
    expect(result.out).toContain('[b.guix] board-overlap: b.guix overlaps a.guix on the board')
    const json = JSON.parse(gui(['lint', design, '--json']).out)
    expect(json).toContainEqual(expect.objectContaining({ level: 'error', where: 'b.guix', code: 'board-overlap' }))
  })

  test('the same in a zipped .gui', () => {
    const result = gui(['lint', zip({ 'a.guix': screen('Welcome', 'x="0" y="0"'), 'b.guix': screen('Sign up', 'x="0" y="0"') })])
    expect(result.code).toBe(1)
    expect(result.out).toContain('board-overlap')
  })

  test('half a position is an error, reported once', () => {
    // The open screen's (a.guix) comes from its own lint; another screen's from the board.
    const result = gui(['lint', folder({ 'a.guix': screen('Welcome', 'x="0"'), 'b.guix': screen('Sign up', 'y="10"') })])
    expect(result.code).toBe(1)
    expect(result.out.match(/board-half-position/g)).toHaveLength(2)
    expect(result.out).toContain('[b.guix] board-half-position')
  })

  test('x/y on the library is a warning', () => {
    const library = LIBRARY.replace('<tokens>', '<col x="0" y="0" w="10" />\n  <tokens>')
    const result = gui(['lint', folder({ 'a.guix': screen('Welcome'), 'b.guix': screen('Sign up') }, library)])
    expect(result.code).toBe(0)
    expect(result.out).toContain('[library.guix] board-position-on-library')
  })

  test('one screen has no board: its position is ignored', () => {
    expect(ok(['lint', folder({ 'a.guix': screen('Welcome', 'x="500" y="200"') })])).toContain('lint clean')
  })
})

describe('edits never write an overlap', () => {
  test('moving a screen onto another is refused; to a free spot, written', () => {
    const design = folder({ 'a.guix': screen('Welcome', 'x="0" y="0"'), 'b.guix': screen('Sign up', 'x="490" y="0"') })
    const refused = gui(['set', design, '--file', 'b.guix', '0', 'x=100'])
    expect(refused.code).toBe(1)
    expect(refused.err).toContain('not written: the screen would overlap another on the board')
    expect(readFileSync(path.join(design, 'b.guix'), 'utf8')).toContain('x="490"')
    ok(['set', design, '--file', 'b.guix', '0', 'x=0', 'y=1000'])
    expect(readFileSync(path.join(design, 'b.guix'), 'utf8')).toContain('<frame x="0" y="1000"')
  })

  test('in a zipped .gui too', () => {
    const design = zip({ 'a.guix': screen('Welcome', 'x="0" y="0"'), 'b.guix': screen('Sign up', 'x="490" y="0"') })
    const refused = gui(['set', design, '--no-preview', '--screen', 'b.guix', '0', 'x=0'])
    expect(refused.code).toBe(1)
    expect(refused.err).toContain('b.guix overlaps a.guix')
    expect(unpack(new Uint8Array(readFileSync(design))).documents!['b.guix']).toContain('x="490"')
  })
})

describe('gui diff: a screen that moved', () => {
  test('moved, placed and unplaced read as one line each', () => {
    const dir = path.join(ROOT, 'git-board')
    mkdirSync(dir, { recursive: true })
    Bun.spawnSync(['git', 'init', '-q'], { cwd: dir })
    const design = path.join(dir, 'app.gui')
    mkdirSync(design)
    writeFileSync(path.join(design, 'a.guix'), screen('Welcome', 'x="0" y="0"'))
    writeFileSync(path.join(design, 'b.guix'), screen('Sign up'))
    writeFileSync(path.join(design, 'c.guix'), screen('Done', 'x="2000" y="0"'))
    Bun.spawnSync(['git', 'add', '-A'], { cwd: dir })
    Bun.spawnSync(['git', '-c', 'user.email=test@example.com', '-c', 'user.name=test', 'commit', '-qm', 'design'], { cwd: dir })

    writeFileSync(path.join(design, 'a.guix'), screen('Welcome', 'x="0" y="1000"'))
    writeFileSync(path.join(design, 'b.guix'), screen('Sign up', 'x="490" y="0"'))
    writeFileSync(path.join(design, 'c.guix'), screen('Done'))
    expect(ok(['diff', design, 'HEAD'])).toBe('moved Welcome to 0, 1000\nplaced Sign up at 490, 0\nunplaced Done (auto-arranged)\n')

    // A move with another change on the screen: the move leads its section, x/y not repeated.
    writeFileSync(path.join(design, 'a.guix'), screen('Welcome', 'x="0" y="1000"').replace('fill="#FFFFFF"', 'fill="#F3F4F6"'))
    const diff = ok(['diff', design, 'HEAD'])
    expect(diff).toContain('Welcome (a.guix):\n  moved Welcome to 0, 1000\n  frame: fill #FFFFFF→#F3F4F6')
    expect(diff).not.toContain('y 0→1000')
  })
})
