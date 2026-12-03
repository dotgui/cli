// `gui run`: a few lines of @dotgui/kit/query run on a design, then one lint-
// checked save. Also the engine behind the simple commands when they're given
// filters (`gui set app.gui col --name 'Card*' radius=12`), so both ways find
// layers the same way and answer the same way.
//
//   gui run app.gui "$('instance', { of: 'button' }).set({ radius: 12 })"
//   gui run app.gui <<'EOF'
//   const card = $('col', { name: 'Card 2' }).duplicate()
//   card.find('text').eq(0).text('Hat')
//   EOF
import vm from 'node:vm'
import path from 'node:path'
import { Collection, query, type Query } from '@dotgui/kit/query'
import { checkBoardChanges, fail, GxError, type Workspace } from './doc'

export interface CommitOptions {
  force?: boolean
  /** Say what would change, and what lint would add, without writing. */
  dryRun?: boolean
}

/** The design as query sees it: the CLI's screens and library, starting on the opened screen. */
export function queryFor(ws: Workspace): { $: Query; home: string } {
  const store = ws.store
  const names = store.screens()
  const home = names.find((name) => name === ws.name || name === path.basename(ws.name)) ?? ws.name
  const screens = names.includes(home) ? names : [home, ...names]
  const $ = query(
    {
      screens: () => screens,
      markupOf: (name) => (name === home ? ws.markup : store.markupOf(name)),
      library: () => ws.library?.markup,
    },
    { screen: home },
  )
  return { $, home }
}

/**
 * Saves what the script changed through the CLI's store (a folder keeps undo
 * history; a zipped .gui is repacked and its preview redrawn). Lint-checked
 * and all or nothing: a screen would overlap another on the board, or a change
 * adds a lint error, and nothing is written.
 */
export async function commit($: Query, ws: Workspace, home: string, options: CommitOptions = {}): Promise<string[]> {
  const warnings = $.warnings().map((line) => `warning: ${line}`)
  if (options.dryRun) {
    const diff = $.diff()
    const issues = $.check().map((issue) => `  ${issue.level} ${issue.screen === home ? '' : `${issue.screen}: `}${issue.where ? `${issue.where}: ` : ''}${issue.message}`)
    return [
      ...$.log(),
      ...warnings,
      ...(diff.length ? ['would change:', ...diff.map((line) => `  ${line}`)] : ['would change nothing']),
      ...(issues.length ? ['lint would add:', ...issues] : diff.length ? ['lint: no new issues'] : []),
      'dry run: nothing written',
    ]
  }
  const result = $.save({ force: options.force })
  const changed = Object.keys(result.screens)
  if (!changed.length && result.library === undefined) return [...result.log, ...warnings]
  if (!options.force) await checkBoardChanges(ws.store, result.screens)
  let library = result.library
  for (const name of changed) {
    const target = name === home ? ws : ws.store.open(name, true)
    ws.store.write(target, result.screens[name], library)
    library = undefined
  }
  // Only the library changed (a library token): written beside the open screen, as it is.
  if (library !== undefined) ws.store.write(ws, ws.markup, library)
  const note = await ws.store.flush()
  return [...result.log, ...warnings, `${options.force ? 'saved (not lint-checked: --force)' : 'saved; lint-checked, no new errors'}${note ? ` · ${note}` : ''}`]
}

/** What the script's last expression gives, as lines: text as it is, a selection as its handles. */
function show(value: unknown, changed: boolean): string[] {
  if (value === undefined || value === null || typeof value === 'function') return []
  if (value instanceof Collection) {
    // After a change the log already says where; a read shows what it found.
    if (changed) return []
    const handles = value.handles()
    return [`${handles.length} layer${handles.length === 1 ? '' : 's'}${handles.length ? `: ${handles.join(', ')}` : ''}`]
  }
  if (typeof value === 'string') return value.split('\n')
  if (Array.isArray(value)) return value.flatMap((item) => (typeof item === 'string' ? [item] : [JSON.stringify(item)]))
  if (typeof value === 'object') return JSON.stringify(value, null, 2).split('\n')
  return [String(value)]
}

/**
 * `$` as a script sees it: the same, except that `gui run` saves at the end, so
 * a `$.save()` in the script (the cheat sheet ends with one) does nothing
 * rather than taking the changes before they're written. `$.screen()` gives
 * the same view of another screen.
 */
function scriptView($: Query): Query {
  return new Proxy($, {
    get(target, prop, receiver) {
      if (prop === 'save') return () => undefined
      if (prop === 'screen') return (name: string) => scriptView(target.screen(name))
      return Reflect.get(target, prop, receiver)
    },
  })
}

/**
 * Runs the script with only `$` in scope (no require, no process, no files):
 * scripts come from your own agent, and this keeps them to the design. It is
 * not a security boundary for untrusted code.
 */
export async function runScript(ws: Workspace, script: string, options: CommitOptions = {}): Promise<string[]> {
  if (!script.trim()) fail("give the query, e.g. gui run app.gui \"$('text', { name: 'Title' }).text('Hi')\"")
  const { $, home } = queryFor(ws)
  let value: unknown
  try {
    value = vm.runInNewContext(script, { $: scriptView($) }, { filename: 'query', timeout: 10_000 })
  } catch (error) {
    if (error instanceof GxError) throw error
    const message = (error as { message?: string })?.message ?? String(error)
    fail(`in the query: ${message}`)
  }
  const changed = $.log().length > 0
  return [...show(value, changed), ...(await commit($, ws, home, options))]
}
