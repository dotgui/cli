// The look-and-edit commands on one fixture design (test/fixtures/shop.gui:
// two screens and a library), in both forms: a folder and a zipped .gui.
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { pack, unpack, type GuiPackage } from '@dotgui/kit/package'
import { rasterize } from '@dotgui/kit/rasterize'

const CLI = path.join(import.meta.dir, '..', 'src', 'cli.ts')
const FIXTURE = path.join(import.meta.dir, 'fixtures', 'shop.gui')
const ROOT = mkdtempSync(path.join(tmpdir(), 'gui-gx-'))
afterAll(() => rmSync(ROOT, { recursive: true, force: true }))

interface Result { out: string; err: string; code: number }

function gui(args: string[], options: { cwd?: string; stdin?: string; env?: Record<string, string> } = {}): Result {
  const proc = Bun.spawnSync(['bun', 'run', CLI, ...args], {
    cwd: options.cwd ?? ROOT,
    env: { ...process.env, ...options.env, NO_COLOR: '1', FORCE_COLOR: '0' },
    stdin: options.stdin === undefined ? 'ignore' : Buffer.from(options.stdin),
  })
  return { out: proc.stdout.toString(), err: proc.stderr.toString(), code: proc.exitCode ?? 0 }
}

function ok(args: string[], options?: Parameters<typeof gui>[1]): string {
  const result = gui(args, options)
  if (result.code !== 0) throw new Error(`gui ${args.join(' ')} failed (${result.code}):\n${result.err}${result.out}`)
  return result.out
}

const read = (file: string) => readFileSync(path.join(FIXTURE, file), 'utf8')

function makeZip(file: string): void {
  writeFileSync(file, pack({
    xml: read('design.guix'),
    documents: { 'design.guix': read('design.guix'), 'settings.guix': read('settings.guix') },
    primary: 'design.guix',
    library: read('library.guix'),
    assets: {},
  }))
}

let counter = 0

/** A fresh copy of the design in one form; `screen()` and `library()` read it back. */
function fresh(form: 'folder' | 'zip') {
  counter += 1
  if (form === 'folder') {
    const dir = path.join(ROOT, `folder-${counter}.gui`)
    cpSync(FIXTURE, dir, { recursive: true })
    return {
      design: dir,
      edit: [dir],
      screen: (name = 'design.guix') => readFileSync(path.join(dir, name), 'utf8'),
      library: () => readFileSync(path.join(dir, 'library.guix'), 'utf8'),
    }
  }
  const file = path.join(ROOT, `zip-${counter}.gui`)
  makeZip(file)
  const pkg = () => unpack(new Uint8Array(readFileSync(file)))
  return {
    design: file,
    // Edits skip the preview redraw, except in the test that checks it.
    edit: [file, '--no-preview'],
    screen: (name = 'design.guix') => pkg().documents![name],
    library: () => pkg().library!,
  }
}

for (const form of ['folder', 'zip'] as const) {
  describe(`${form} form: look`, () => {
    const d = fresh(form)

    test('map and screens', () => {
      const map = ok(['map', d.design])
      expect(map).toContain('design.guix "Cart" · root 2 col "Screen" 390×844')
      expect(map).toContain('other screens (look or edit with --screen <name>): settings.guix')
      expect(ok(['screens', d.design])).toContain('settings.guix "Settings"')
    })

    test('outline', () => {
      const out = ok(['outline', d.design])
      expect(out).toContain('2.0 row "Header"')
      expect(out).toContain('2.3 instance button label="Checkout"')
      expect(ok(['outline', d.design, '2.1', '--depth', '0'])).toBe('2.1 col "Card" fill×· (+2 inside)\n')
    })

    test('find by selector, text, value, in the library and on every screen', () => {
      expect(ok(['find', d.design, 'text[fill="#6B7280"]']).trim().split('\n')).toHaveLength(3)
      expect(ok(['find', d.design, '-t', 'sneak'])).toContain('2.1.0 text "Sneakers" · in "Screen" › "Card"')
      expect(ok(['find', d.design, '-v', '$gap'])).toContain('gap="$gap"')
      expect(ok(['find', d.design, 'component', '--lib'])).toContain('lib:2.0 component')
      const all = ok(['find', d.design, '--screen', 'all', 'instance'])
      expect(all).toContain('design.guix:\n  2.3 instance')
      expect(all).toContain('settings.guix:\n  0.1 instance')
    })

    test('show and inspect', () => {
      expect(ok(['show', d.design, '2.0', '--depth', '0'])).toContain('<!-- 2 inside: gui show 2.0 -->')
      const inspect = ok(['inspect', d.design, '2.3'])
      expect(inspect).toContain('component button "Button" (library)')
      expect(inspect).toContain('prop label:string = "Checkout"')
      expect(ok(['inspect', d.design, '2.0.0'])).toContain('fill = $ink → #111827')
    })

    test('refs, tokens, styles, components, hardcoded', () => {
      // refs and components cover every screen by default; --screen narrows to one.
      expect(ok(['refs', d.design, 'ink'])).toContain('token $ink: 4 uses on 2 of 2 screens\n  design.guix: 3\n')
      expect(ok(['refs', d.design, 'ink', '--screen', 'design.guix'])).toContain('token $ink: 3 uses')
      expect(ok(['tokens', d.design, '--type', 'color'])).toContain('$primary color #2563EB (library)')
      expect(ok(['styles', d.design])).toContain('text-style "Body" 16/22 · 5 uses')
      expect(ok(['components', d.design])).toBe('button "Button" props: label:string · 2 uses on 2 screens: design.guix, settings.guix · declared in library\ncovered 2 of 2 screens\n')
      expect(ok(['components', d.design, '--screen', 'design.guix'])).toContain('button "Button" props: label:string (library) · 1 instance')
      expect(ok(['hardcoded', d.design])).toContain('#6b7280 ×3 (fill) first at 2.0.1')
    })

    test('--screen all on the look commands, with the coverage line', () => {
      expect(ok(['tokens', d.design, '--screen', 'all', '--type', 'color'])).toContain('$ink color #111827 · 4 uses on 2 screens: design.guix, settings.guix · declared in library')
      const outline = ok(['outline', d.design, '--screen', 'all', '--depth', '1'])
      expect(outline).toContain('design.guix:\n  2 col "Screen"')
      expect(outline).toContain('settings.guix:\n  0 col "Settings"')
      expect(outline).toEndWith('covered 2 of 2 screens\n')
      expect(ok(['hardcoded', d.design, '--screen', 'all'])).toContain('covered 2 of 2 screens')
      const find = ok(['find', d.design, '-t', 'Cart', '--screen', 'all'])
      expect(find).toStartWith('1 match on 1 of 2 screens (none on settings.guix)\ndesign.guix:\n')
      expect(gui(['inspect', d.design, '2.1', '--screen', 'all']).err).toContain('pick one screen for inspect')
    })

    test('find --count and --json', () => {
      expect(ok(['find', d.design, 'instance', '--screen', 'all', '--count'])).toBe('2 matches on 2 of 2 screens\n')
      expect(ok(['find', d.design, '-t', 'cart', '--count'])).toBe('1 match\n')
      const json = JSON.parse(ok(['find', d.design, 'instance', '--of', 'button', '--json']))
      expect(json).toEqual([{ handle: '2.3', screen: 'design.guix', tag: 'instance', name: null, text: null, attrs: { component: 'button', label: 'Checkout' } }])
    })

    test('context and spec', () => {
      const context = ok(['context', d.design, 'make the card corners rounder'])
      expect(context).toContain('## Open screen: design.guix')
      expect(context).toContain('## Layers matching card, corner, rounder')
      expect(ok(['spec', 'radius'])).toContain('`radius`')
    })

    test('another screen with --screen', () => {
      expect(ok(['outline', d.design, '--screen', 'settings'])).toContain('0 col "Settings"')
      expect(ok(['map', d.design, '--screen', 'Settings'])).toContain('settings.guix "Settings"')
    })

    test('lint', () => {
      expect(ok(['lint', d.design])).toContain('design.guix: lint clean')
      expect(ok(['lint', d.design, '--screen', 'settings'])).toContain('settings.guix: lint clean')
    })

    test('errors are one line', () => {
      const result = gui(['show', d.design, '9.9'])
      expect(result.code).toBe(1)
      expect(result.err).toBe('gui: no node at 9.9; handles shift after inserts, moves and deletes, so look again with gui outline\n')
    })
  })

  describe(`${form} form: edit`, () => {
    let d: ReturnType<typeof fresh>
    beforeEach(() => {
      d = fresh(form)
    })

    test('set and text', () => {
      expect(ok(['set', ...d.edit, '2.1', 'radius=12', 'p='])).toContain('set radius=12 -p on 2.1')
      expect(d.screen()).toContain('<col name="Card" w="fill" radius="12" fill="#F3F4F6" gap="4">')
      expect(ok(['text', ...d.edit, '2.0.1', '3 items'])).toContain('saved; lint-checked, no new errors')
      expect(d.screen()).toContain('value="3 items"')
    })

    test('replace and insert (markup as an argument and on stdin)', () => {
      ok(['replace', ...d.edit, '2.3', '<text name="Note" value="Hi" />'])
      expect(d.screen()).toContain('<text name="Note" value="Hi" />')
      expect(ok(['insert', ...d.edit, '2.0', '<text name="Badge" value="Sale" />'])).toContain('inserted → 2.0.2')
      expect(ok(['insert', ...d.edit, '--after', '2.1', '-'], { stdin: '<rect name="Divider" w="fill" h="1" fill="#E5E7EB" />' })).toContain('inserted → 2.2')
      expect(d.screen()).toContain('name="Divider"')
    })

    test('delete and duplicate', () => {
      ok(['delete', ...d.edit, '2.2'])
      expect(d.screen()).not.toContain('Card 2')
      expect(ok(['duplicate', ...d.edit, '2.1'])).toContain('duplicated → 2.2')
      expect(d.screen().match(/name="Card"/g)).toHaveLength(2)
    })

    test('move, wrap and unwrap', () => {
      expect(ok(['move', ...d.edit, '2.0.1', '2.1'])).toContain('moved → 2.1.2')
      expect(ok(['wrap', ...d.edit, '2.1.0', '2.1.1', '--in', 'row'])).toContain('wrapped in <row> 2.1.0')
      expect(ok(['unwrap', ...d.edit, '2.0'])).toContain('unwrapped → 2.0')
      expect(d.screen()).not.toContain('name="Header"')
    })

    test('tokenize, rename, token', () => {
      expect(ok(['tokenize', ...d.edit, '#6B7280', 'muted'])).toContain('added $muted = #6B7280; #6B7280 → $muted in 3 places')
      ok(['rename', ...d.edit, 'surface', 'canvas'])
      ok(['rename', ...d.edit, 'Body', 'Copy'])
      expect(ok(['token', ...d.edit, 'gap', '16'])).toContain('updated $gap')
      expect(ok(['token', ...d.edit, 'accent', 'theme-light=#FFFFFF', 'theme-dark=#000000'])).toContain('added $accent')
      const screen = d.screen()
      expect(screen).toContain('fill="$muted"')
      expect(screen).toContain('fill="$canvas"')
      expect(screen).toContain('text-style="Copy"')
      expect(screen).toContain('<number name="gap" value="16" />')
      expect(screen).toContain('<mode name="theme" values="light dark" default="light"')
    })

    test('a library token changes in the library', () => {
      expect(ok(['token', ...d.edit, 'primary', '#1D4ED8'])).toContain('updated $primary in library.guix (every screen follows)')
      // Only the token's line changes: the library keeps its own formatting.
      expect(d.library()).toBe(read('library.guix').replace('#2563EB', '#1D4ED8'))
      expect(d.screen()).toBe(read('design.guix'))
    })

    test('componentize', () => {
      expect(ok(['componentize', ...d.edit, '2.1', '--name', 'Item', '--also', '2.2'])).toContain('made component item "Item"')
      expect(d.screen().match(/<instance component="item"/g)).toHaveLength(2)
    })

    test('apply several ops at once, and nothing when one fails', () => {
      const ops = JSON.stringify([{ op: 'set', target: '2.1', attrs: { radius: '16' } }, { op: 'delete', target: '2.2' }])
      expect(ok(['apply', ...d.edit, ops])).toContain("deleted 2.2 (later siblings' handles shifted)")
      expect(d.screen()).toContain('radius="16"')
      const before = d.screen()
      const failed = gui(['apply', ...d.edit, JSON.stringify([{ op: 'set', target: '2.1', attrs: { radius: '4' } }, { op: 'unwrap', target: '9' }])])
      expect(failed.code).toBe(1)
      expect(failed.err).toContain('nothing was written')
      expect(d.screen()).toBe(before)
    })

    test('an edit that adds a lint error is not written', () => {
      const result = gui(['set', ...d.edit, '2.1', 'fill=$nope'])
      expect(result.code).toBe(1)
      expect(result.err).toContain('not written: the edit adds 1 lint error')
      expect(d.screen()).toBe(read('design.guix'))
    })

    test('edit another screen with --screen', () => {
      ok(['text', ...d.edit, '--screen', 'settings', '0.0', 'Preferences'])
      expect(d.screen('settings.guix')).toContain('value="Preferences"')
      expect(d.screen()).toBe(read('design.guix'))
    })
  })
}

describe('folder form only', () => {
  test('undo and diff since the first edit', () => {
    const d = fresh('folder')
    expect(ok(['diff', d.design])).toContain('no edits yet')
    ok(['set', d.design, '2.1', 'radius=12'])
    ok(['text', d.design, '2.0.1', '3 items'])
    // A short list by default, like gui diff <ref>; --raw for the line diff.
    expect(ok(['diff', d.design])).toBe('Subtitle: value "2 items"→"3 items" · 2.0.1\nCard: radius 8→12 · 2.1\n')
    const raw = ok(['diff', d.design, '--raw'])
    expect(raw).toContain('-     <col name="Card" w="fill" radius="8"')
    expect(raw).toContain('+     <col name="Card" w="fill" radius="12"')
    expect(ok(['undo', d.design])).toBe('undid the last edit\n')
    expect(d.screen()).toContain('value="2 items"')
    expect(ok(['undo', d.design])).toBe('undid the last edit\n')
    expect(d.screen()).toBe(read('design.guix'))
    expect(ok(['undo', d.design])).toBe('nothing to undo\n')
  })

  test('diff since the first edit includes a library change', () => {
    const d = fresh('folder')
    ok(['token', d.design, 'primary', '#1D4ED8'])
    ok(['set', d.design, '2.1', 'radius=12'])
    expect(ok(['diff', d.design])).toBe('Cart (design.guix):\n  Card: radius 8→12 · 2.1\nlibrary:\n  token $primary #2563EB→#1D4ED8\n')
  })

  test('the screen in the current folder, chosen by $GX_FILE or as the only one', () => {
    const dir = path.join(ROOT, 'workspace')
    cpSync(FIXTURE, dir, { recursive: true })
    rmSync(path.join(dir, 'settings.guix'))
    cpSync(path.join(FIXTURE, 'settings.guix'), path.join(dir, 'screens', 'settings.guix'))
    expect(ok(['outline', '--depth', '0'], { cwd: dir })).toBe('2 col "Screen" 390×844 (+10 inside)\n')
    expect(ok(['outline', '--depth', '0'], { cwd: dir, env: { GX_FILE: 'screens/settings.guix' } })).toBe('0 col "Settings" 390×844 (+2 inside)\n')
    ok(['set', '2.1', 'radius=12'], { cwd: dir })
    expect(existsSync(path.join(dir, '.gx', 'base-design.guix'))).toBe(true)
    ok(['text', '--screen', 'settings', '0.0', 'Prefs'], { cwd: dir })
    expect(readFileSync(path.join(dir, 'screens', 'settings.guix'), 'utf8')).toContain('value="Prefs"')
    expect(ok(['lint'], { cwd: dir })).toContain('lint clean')
  })
})

/** A preview.webp as kit's previewImage writes it: lossy (VP8), 2× the 390-wide screen, and `ratio` times smaller than the lossless render. */
async function expectSmallPreview(webp: Uint8Array, pkg: GuiPackage, ratio: number): Promise<void> {
  expect(String.fromCharCode(...webp.slice(8, 16))).toBe('WEBPVP8 ')
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength)
  expect(view.getUint16(26, true) & 0x3fff).toBe(780)
  const lossless = (await rasterize(pkg, { format: 'webp' })).image!
  expect(webp.length).toBeLessThan(lossless.length / ratio)
  expect(webp.length).toBeLessThan(100_000)
}

describe('zip form only', () => {
  test('undo points to git', () => {
    const d = fresh('zip')
    const result = gui(['undo', d.design])
    expect(result.code).toBe(1)
    expect(result.err).toContain('a zipped .gui keeps no edit history')
  })

  test('an edit refreshes preview.webp unless --no-preview', async () => {
    const d = fresh('zip')
    const out = ok(['set', d.design, '2.1', 'radius=12'])
    const pkg = unpack(new Uint8Array(readFileSync(d.design)))
    expect(out).toContain('preview updated')
    await expectSmallPreview(pkg.preview!, pkg, 1)
    ok(['set', d.design, '2.1', 'radius=14', '--no-preview'])
    expect(unpack(new Uint8Array(readFileSync(d.design))).preview).toEqual(pkg.preview)
  })
})

describe('gui write', () => {
  test('writes a small, lossy preview.webp', async () => {
    const file = path.join(ROOT, 'written.gui')
    const rows = Array.from({ length: 12 }, (_, i) => `<row w="fill" h="56" p="8" gap="12" radius="12" fill="linear-gradient(${i * 30}deg, #3B5BFD, #F5F0E8)"><ellipse w="40" h="40" fill="#FF8800" /><text value="Row ${i}: a line of copy" font-size="16" fill="#111827" /></row>`).join('')
    ok(['write', file], { stdin: `<gui version="0.4.4" name="Rows"><col w="390" h="844" p="16" gap="8" fill="#FFFFFF">${rows}</col></gui>` })
    const pkg = unpack(new Uint8Array(readFileSync(file)))
    // Gradients and photos are where lossless grows: here lossy is a fraction of it.
    await expectSmallPreview(pkg.preview!, pkg, 3)
  })
})

describe('gui diff against git', () => {
  function repo(name: string): string {
    const dir = path.join(ROOT, name)
    rmSync(dir, { recursive: true, force: true })
    Bun.spawnSync(['mkdir', '-p', dir])
    Bun.spawnSync(['git', 'init', '-q'], { cwd: dir })
    return dir
  }
  function commit(dir: string): void {
    Bun.spawnSync(['git', 'add', '-A'], { cwd: dir })
    Bun.spawnSync(['git', '-c', 'user.email=test@example.com', '-c', 'user.name=test', 'commit', '-qm', 'design'], { cwd: dir })
  }

  for (const form of ['folder', 'zip'] as const) {
    test(`${form}: what a designer changed, in a few lines`, () => {
      const dir = repo(`git-${form}`)
      const design = path.join(dir, 'app.gui')
      if (form === 'folder') cpSync(FIXTURE, design, { recursive: true })
      else makeZip(design)
      commit(dir)
      expect(ok(['diff', design, 'HEAD'])).toBe('no changes since HEAD\n')
      const edit = form === 'zip' ? [design, '--no-preview'] : [design]
      ok(['set', ...edit, '2.1', 'radius=12'])
      ok(['delete', ...edit, '2.0.1'])
      ok(['token', ...edit, 'primary', '#1D4ED8'])
      ok(['insert', ...edit, '2', '<text name="Total" value="$132" />'])
      if (form === 'folder') writeFileSync(path.join(design, 'profile.guix'), '<gui version="0.4.4" name="Profile"><col w="390" h="844" /></gui>')
      const diff = ok(['diff', design, 'HEAD'])
      expect(diff).toContain('Card: radius 8→12 · 2.1')
      expect(diff).toContain('Header: Subtitle removed')
      expect(diff).toContain('Screen: Total added · 2.4')
      expect(diff).toContain('token $primary #2563EB→#1D4ED8')
      if (form === 'folder') expect(diff).toContain('new screen: Profile (profile.guix)')
      expect(diff.split('\n').length).toBeLessThan(15)
      expect(ok(['diff', design, 'HEAD', '--raw'])).toContain('-     <col name="Card" w="fill" radius="8"')
      if (form === 'zip') expect(ok(['diff', design])).toBe(diff)
    })
  }

  test('a ref that does not exist, and a design that is new since', () => {
    const dir = repo('git-new')
    writeFileSync(path.join(dir, 'readme'), 'x')
    commit(dir)
    const design = path.join(dir, 'app.gui')
    makeZip(design)
    expect(ok(['diff', design, 'HEAD'])).toContain("isn't in git at HEAD: it's new (2 screens)")
    expect(gui(['diff', design, 'nope']).err).toContain('no commit nope')
  })
})

for (const form of ['folder', 'zip'] as const) {
  describe(`${form} form: gui run and filters`, () => {
    test('run reads: a selection shows its handles; text comes back as it is', () => {
      const d = fresh(form)
      expect(ok(['run', d.design, "$('text', { text: '$*' })"])).toBe('2 layers: 2.1.1, 2.2.1\n')
      expect(ok(['run', d.design, "$('instance').attr('label')"])).toBe('Checkout\n')
    })

    test('run runs several steps and saves once', () => {
      const d = fresh(form)
      const script = [
        "const card = $('col', { name: 'Card 2' }).duplicate().set({ name: 'Card 3' })",
        "card.find('text').eq(0).text('Hat')",
        "card.find('text').eq(1).text('$30')",
      ].join('\n')
      expect(ok(['run', ...d.edit, '-'], { stdin: script })).toBe(
        'duplicated 2.2 → 2.3\nset name=Card 3 on 2.3\ntext "Hat" on 2.3.0\ntext "$30" on 2.3.1\nsaved; lint-checked, no new errors\n',
      )
      expect(d.screen()).toContain('<col name="Card 3"')
      expect(d.screen()).toContain('value="Hat"')
    })

    test('run changes every screen and the library in one save', () => {
      const d = fresh(form)
      ok(['run', ...d.edit, "$('text', { uses: 'Title', screen: 'all' }).set({ fill: '$primary' }); $.token('primary', '#1D4ED8')"])
      expect(d.screen()).toContain('value="Your cart" text-style="Title" fill="$primary"')
      expect(d.screen('settings.guix')).toContain('value="Settings" text-style="Title" fill="$primary"')
      expect(d.library()).toContain('<color name="primary" value="#1D4ED8" />')
    })

    test('run refuses a lint error, writes nothing, and says why', () => {
      const d = fresh(form)
      const result = gui(['run', ...d.edit, "$('text', { name: 'Title' }).set({ fill: '$nope' }); $('col', { name: 'Card' }).set({ radius: 4 })"])
      expect(result.code).toBe(1)
      expect(result.err).toContain('not saved: the changes add 1 lint error')
      expect(d.screen()).toContain('<col name="Card" w="fill" radius="8"')
    })

    test('run --dry-run says what would change and writes nothing', () => {
      const d = fresh(form)
      const out = ok(['run', ...d.edit, "$('col', { name: 'Card' }).set({ radius: 12 })", '--dry-run'])
      expect(out).toContain('would change:\n  Card: radius 8→12 · 2.1')
      expect(out).toContain('dry run: nothing written')
      expect(d.screen()).toContain('<col name="Card" w="fill" radius="8"')
    })

    test('run errors: typos, script errors, and nothing but $ in scope', () => {
      const d = fresh(form)
      expect(gui(['run', d.design, "$('text', { nmae: 'x' })"]).err).toContain('unknown filter "nmae"')
      expect(gui(['run', d.design, "$('text'"]).err).toContain('in the query:')
      expect(gui(['run', d.design, "require('fs')"]).err).toContain('require is not defined')
    })

    test('filters on the simple commands', () => {
      const d = fresh(form)
      expect(ok(['find', d.design, 'instance', '--of', 'button'])).toBe('2.3 instance button label="Checkout"\n')
      expect(ok(['set', ...d.edit, '--name', 'Card*', 'radius=12'])).toBe('set radius=12 on 2.1, 2.2\nsaved; lint-checked, no new errors\n')
      expect(ok(['text', ...d.edit, '--name', 'Title', 'Bag'])).toContain('text "Bag" on 2.0.0')
      expect(ok(['remove', ...d.edit, '--name', 'Subtitle'])).toContain('removed 2.0.1')
      expect(ok(['set', ...d.edit, '--uses', 'Title', '--screen', 'all', 'fill=$primary'])).toContain('on 2.0.0, settings.guix 0.0')
      expect(d.screen()).toContain('<col name="Card 2" w="fill" radius="12"')
      expect(d.screen()).not.toContain('Subtitle')
      expect(d.screen('settings.guix')).toContain('fill="$primary"')
    })

    test('a change that matches nothing fails, writes nothing, and says what is there', () => {
      const d = fresh(form)
      const result = gui(['remove', ...d.edit, '--name', 'Nope'])
      expect(result.code).toBe(1)
      expect(result.err).toContain("nothing changed: .remove() on $({ name: 'Nope' }), which matched nothing on design.guix\n  names here: Screen, Header, Title")
      expect(d.screen()).toBe(read('design.guix'))
    })

    test('--within: a screen, all, or inside a layer; --screen names the open screen too', () => {
      const d = fresh(form)
      expect(ok(['find', d.design, 'text', '--within', '2.1'])).toBe('2.1.0 text "Sneakers"\n2.1.1 text "$120"\n')
      expect(ok(['set', ...d.edit, 'instance', '--within', 'all', 'label=Go'])).toContain('on 2.3, settings.guix 0.1')
      expect(ok(['map', d.design, '--screen', 'design.guix'])).toContain('design.guix "Cart"')
    })

    test('attribute typos fail with the real names', () => {
      const d = fresh(form)
      expect(gui(['set', ...d.edit, 'instance', '--of', 'button', 'lable=Bags']).err).toContain('did you mean label?')
    })

    test('--dry-run on a plain edit', () => {
      const d = fresh(form)
      expect(ok(['set', ...d.edit, '2.1', 'radius=12', '--dry-run'])).toContain('would change:\n  Card: radius 8→12 · 2.1')
      expect(d.screen()).toContain('<col name="Card" w="fill" radius="8"')
    })
  })
}

test('gui run: a $.save() in the script is harmless; the CLI still saves at the end', () => {
  const d = fresh('folder')
  ok(['run', ...d.edit, "$('col', { name: 'Card' }).set({ radius: 12 }); $.screen('settings')('instance').set({ label: 'Done' }); $.save()"])
  expect(d.screen()).toContain('<col name="Card" w="fill" radius="12"')
  expect(d.screen('settings.guix')).toContain('label="Done"')
})

describe('gui audit', () => {
  test('every screen, ids, fixes and the coverage line; --only and --json', () => {
    const d = fresh('folder')
    const out = ok(['audit', d.design])
    expect(out).toContain('error a11y:b95a  text #6b7280 on #f3f4f6: 4.4:1, below 4.5:1 ×2\n      at design.guix 2.1.1, 2.2.1')
    expect(out).toEndWith('covered 2 of 2 screens · 5 findings (a11y 1, values 3, repeats 1)\n')
    expect(ok(['audit', d.design, '--only', 'values'])).toEndWith('· 3 findings (values 3)\n')
    expect(JSON.parse(ok(['audit', d.design, '--json'])).covered).toBe(2)
    expect(gui(['audit', d.design, '--only', 'colour']).err).toContain('unknown category "colour"')
  })

  test('--check fails while a finding remains and passes once it is fixed', () => {
    const d = fresh('folder')
    const check = gui(['audit', d.design, '--check', 'a11y:b95a'])
    expect(check.code).toBe(1)
    expect(check.err).toContain('remains  a11y:b95a')
    ok(['set', ...d.edit, 'text', '--fill', '#6B7280', 'fill=#374151'])
    expect(ok(['audit', d.design, '--check', 'a11y:b95a'])).toBe('resolved a11y:b95a\ncovered 2 of 2 screens · nothing remains\n')
  })
})

test('gui similar: repeated layouts across screens, with the component they would become', () => {
  const d = fresh('folder')
  const out = ok(['similar', d.design])
  expect(out).toContain('"Card"  ×2 on 1 screen  (3 layers each)')
  expect(out).toContain('  props     title (text), price (text)')
  expect(out).toContain('  make it   gui componentize repeat:4e86 --name "Card"')
  expect(out).toEndWith('covered 2 of 2 screens · 1 group\n')
  expect(ok(['similar', d.design, '2.2'])).toContain('"Card"')
  expect(JSON.parse(ok(['similar', d.design, '--json'])).groups[0].count).toBe(2)
})

test('gui values: colours, type and spacing by how they are used', () => {
  const d = fresh('folder')
  const out = ok(['values', d.design])
  expect(out).toContain('$ink          #111827  ×4 on 2   heading ×2 · body ×2')
  expect(out).toContain('      on #f3f4f6 4.4:1 ✗ below 4.5:1 (design.guix 2.1.1, design.guix 2.2.1)')
  expect(out).toEndWith('covered 2 of 2 screens\n')
  expect(ok(['values', d.design, '--only', 'spacing'])).toStartWith('spacing\n')
  expect(gui(['values', d.design, '--only', 'colors']).err).toContain('unknown part "colors"')
})

test('gui landmarks, flows and map --design', () => {
  const d = fresh('folder')
  expect(ok(['landmarks', d.design])).toBe('design.guix    header 2.0 "Your cart 2 items"\nsettings.guix  none found\ncovered 2 of 2 screens · ? = found by position, a guess\n')
  expect(ok(['flows', d.design])).toEndWith('covered 2 of 2 screens\n')
  const map = ok(['map', d.design, '--design'])
  expect(map).toStartWith('design    2 screens · 1 components · 4 tokens · 2 styles · library\nscreens\n')
  expect(map).toContain('components\n  button ×2 on 2 · in library')
  expect(map).toContain('repeats   (gui similar)')
  expect(map).toEndWith('covered 2 of 2 screens\n')
})

for (const form of ['folder', 'zip'] as const) {
  describe(`${form} form: design-system edits`, () => {
    test('componentize repeat:<id> from gui similar, with readable props', () => {
      const d = fresh(form)
      const id = ok(['similar', d.design]).match(/^(repeat:[0-9a-f]{4})/)![1]
      expect(ok(['componentize', ...d.edit, id, '--name', 'Card'])).toContain('made component card "Card" (2 props)')
      expect(d.screen()).toContain('<instance component="card" w="fill" title="Socks" price="$12" />')
    })

    test('promote a token to the library, with every screen that declares it', () => {
      const d = fresh(form)
      expect(ok(['promote', ...d.edit, '$surface'])).toContain('promoted $surface to the library; removed from design.guix')
      expect(d.library()).toContain('<color name="surface" value="#FFFFFF"')
      expect(d.screen()).not.toContain('<color name="surface"')
    })

    test('tokenize --auto: raw colours a visible token has', () => {
      const d = fresh(form)
      ok(['promote', ...d.edit, '$surface'])
      expect(ok(['tokenize', ...d.edit, '--auto'])).toContain('tokenized 1 raw colour: $surface ×1')
      expect(d.screen('settings.guix')).toContain('fill="$surface"')
    })

    test('swap a copy onto a component; a component another screen declares asks for promote', () => {
      const d = fresh(form)
      ok(['componentize', ...d.edit, '2.1', '--name', 'Card'])
      expect(ok(['swap', ...d.edit, 'col', '--fill', '#F3F4F6', '--component', 'card'])).toContain('swapped 3.2 onto card')
      expect(d.screen()).toContain('<instance component="card" w="fill" title="Socks" price="$12" />')
    })
  })
}

for (const form of ['folder', 'zip'] as const) {
  describe(`${form} form: safe delete and screens`, () => {
    test('a token or style still in use is not deleted without --force', () => {
      const d = fresh(form)
      expect(gui(['delete', ...d.edit, '0.0']).err).toContain('$surface is used 1 time on 1 screen (gui refs surface); change those first, or --force')
      expect(gui(['delete', ...d.edit, '1.0']).err).toContain('text-style "Body" is used 5 times on 1 screen')
      expect(d.screen()).toContain('<color name="surface"')
    })

    test('gui screen add, duplicate, rename, delete', () => {
      const d = fresh(form)
      expect(ok(['screen', ...d.edit, 'add', '03-checkout'])).toStartWith('added screen 03-checkout.guix "Checkout"')
      expect(d.screen('03-checkout.guix')).toContain('<text name="Title" value="Checkout"')
      expect(ok(['screen', ...d.edit, 'duplicate', 'settings', '04-profile', '--title', 'Profile'])).toStartWith('duplicated settings.guix → 04-profile.guix')
      expect(ok(['screen', ...d.edit, 'rename', '04-profile', '04-account'])).toStartWith('renamed 04-profile.guix → 04-account.guix')
      expect(d.screen('04-account.guix')).toContain('<gui version="0.4.4" name="Profile">')
      expect(ok(['screen', ...d.edit, 'delete', '03-checkout'])).toStartWith('deleted screen 03-checkout.guix')
      expect(ok(['screens', d.design])).toContain('04-account.guix "Profile"')
      expect(gui(['screen', ...d.edit, 'add', 'bad name']).err).toContain("can't be a screen's file name")
    })
  })
}

for (const form of ['folder', 'zip'] as const) {
  test(`${form} form: checkpoint, diff --since, restore`, () => {
    const d = fresh(form)
    const name = `t${counter}`
    expect(ok(['checkpoint', d.design, name])).toStartWith(`checkpoint ${name}: 2 screens and the library`)
    ok(['set', ...d.edit, 'col', '--name', 'Card', 'radius=20'])
    ok(['screen', ...d.edit, 'add', '03-new'])
    expect(ok(['diff', d.design, '--since', name])).toBe(`new screen: New (03-new.guix)\nCart (design.guix):\n  Card: radius 8→20 · 2.1\n`)
    expect(ok(['restore', ...d.edit, name])).toContain(`restored ${name}: design.guix, 03-new.guix (removed)`)
    expect(ok(['diff', d.design, '--since', name])).toBe(`no changes since ${name}\n`)
    expect(gui(['restore', d.design, 'nope']).err).toContain('no checkpoint nope')
  })
}

test('gui commands and gui reference', () => {
  expect(ok(['commands', '--read-only']).split('\n')).toContain('audit')
  expect(ok(['commands', '--writes']).split('\n')).toContain('run')
  expect(JSON.parse(ok(['commands', '--json'])).find((item: { name: string }) => item.name === 'set')).toEqual({ name: 'set', writes: true })
  expect(ok(['reference'])).toStartWith('# gui — reference for agents')
})

test('audit → components: repeats in the audit, componentize repeat:<id> on the copies built the same, then --check', () => {
  const d = fresh('folder')
  // A third card with an extra layer: a near copy.
  ok(['insert', ...d.edit, '2', '--at', '3', '<col name="Card 3" w="fill" radius="8" fill="#F3F4F6" p="12" gap="4"><text value="Hat" text-style="Body" fill="$ink" /><text value="$30" text-style="Body" fill="#6B7280" /><text value="New" text-style="Body" /></col>'])
  const audit = ok(['audit', d.design, '--only', 'repeats'])
  const id = audit.match(/repeats:([0-9a-f]{4})/)![1]
  expect(audit).toContain(`warn  repeats:${id}  "Card" ×3 on 1 screen could be one component (2 built the same, 1 near)`)
  expect(audit).toContain(`fix gui componentize repeat:${id} --name "Card"`)
  const made = ok(['componentize', ...d.edit, `repeat:${id}`, '--name', 'Card'])
  expect(made).toContain('made component card "Card"')
  expect(made).toContain('left as they are: 1 near copy (2.3): their optional layers differ')
  expect(ok(['audit', d.design, '--check', `repeats:${id}`])).toBe(`resolved repeats:${id}\ncovered 2 of 2 screens · nothing remains\n`)
})

for (const form of ['folder', 'zip'] as const) {
  test(`${form} form: editing components — body, props, variants`, () => {
    const d = fresh(form)
    expect(ok(['prop', d.design, 'button'])).toBe('label  string on button-label\n')
    expect(gui(['props', ...d.edit, 'lable=Pay']).err).toContain('button has no prop "lable"; it has: label')
    ok(['props', ...d.edit, 'label=Pay'])
    expect(ok(['set', ...d.edit, '--component', 'button', 'row', 'align=middle-center', 'radius=12'])).toContain('on library 2.0.1')
    expect(ok(['prop', ...d.edit, 'button', 'add', 'tone', '--target', 'row', '--bind', 'fill'])).toContain('added prop tone (color) to button, on button-row')
    ok(['prop', ...d.edit, 'button', 'rename', 'label', 'text'])
    expect(d.screen('settings.guix')).toContain('<instance component="button" text="Save" />')
    expect(ok(['variants', ...d.edit, 'button', 'state=default,disabled', '--looks', '{"state=disabled":{"fill":"#9CA3AF"}}'])).toContain('made button a set of 2 variants (state: default | disabled); 2 instances now button-default')
    expect(ok(['variant', ...d.edit, '--screen', 'all', 'state=disabled'])).toContain('variant 2.3 → button-disabled, settings.guix 0.1 → button-disabled')
    expect(d.library()).toContain('<variant id="button-disabled" state="disabled">')
    expect(gui(['variant', ...d.edit, 'state=nope']).err).toContain('button has no state=nope; state: default | disabled')
  })
}

test('gui insert and replace check the components they place', () => {
  const d = fresh('folder')
  expect(gui(['insert', ...d.edit, '2', '<instance component="buton" label="Go" />']).err).toContain('no component buton on design.guix or in the library; did you mean button?')
  expect(gui(['insert', ...d.edit, '2', '<instance component="button" lable="Go" />']).err).toContain('button has no prop "lable"; did you mean label?; it has: label')
  expect(ok(['insert', ...d.edit, '2', '<instance component="button" label="Help" />'])).toContain('inserted → 2.4')
})

test('gui resolve and gui audit --screen', () => {
  const d = fresh('folder')
  const out = ok(['resolve', d.design, 'button, card, date picker'])
  expect(out).toContain('"button"       matched   button (library) · props label')
  expect(out).toContain('"card"         missing   not a component, but built by hand ×2 on 1 screen: gui componentize repeat:')
  expect(out).toContain('"date picker"  missing   nothing in the design; build it with role="date-picker"')
  expect(ok(['audit', d.design, '--screen', 'settings'])).toContain('covered 1 of 2 screens')
})

test('gui render --layer draws one layer, small', () => {
  const d = fresh('folder')
  const out = path.join(ROOT, `card-${counter}.png`)
  expect(ok(['render', d.design, '--layer', 'col[name="Card"]', '-o', out])).toContain('col[name="Card"] at 16,58 358×72 · scale 1')
  const png = readFileSync(out)
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([374, 88])
})

for (const form of ['folder', 'zip'] as const) {
  test(`${form} form: gui icons — SVGs into assets and library icon components`, () => {
    const d = fresh(form)
    const dir = path.join(ROOT, `svg-${counter}`)
    cpSync(FIXTURE, path.join(ROOT, `unused-${counter}`), { recursive: true })
    require('node:fs').mkdirSync(dir)
    writeFileSync(path.join(dir, 'search.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M3 3h18v18H3z"/></svg>')
    writeFileSync(path.join(dir, 'bad.svg'), '<svg><path d="M0 0"/></svg>')
    expect(gui(['icons', ...d.edit, path.join(dir, 'bad.svg')]).err).toContain("bad.svg has no viewBox or width/height; it can't be sized")
    expect(ok(['icons', ...d.edit, path.join(dir, 'search.svg'), '--color', '$ink'])).toContain('added 1 icon component to the library (icon-search)')
    expect(d.library()).toContain('mask-src="assets/icons/search.svg"')
    expect(ok(['insert', ...d.edit, '2.0', '<instance component="icon-search" color="$primary" />'])).toContain('inserted → 2.0.2')
  })
}

test('gui render --layer draws an instance too', () => {
  const d = fresh('folder')
  const out = path.join(ROOT, `button-${counter}.png`)
  expect(ok(['render', d.design, '--layer', '2.3', '-o', out])).toContain('2.3 at 16,')
})
