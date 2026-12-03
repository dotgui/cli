/**
 * `gui lint` — validate a design's screen against its library. Takes every
 * form the edit commands do: a zipped .gui, a folder-form .gui, a folder of
 * .guix files, one .guix, or (no argument) the screen in the current folder.
 * Popover's `gx check` is this command.
 */
import { lintMarkup, type LintIssue } from '@dotgui/kit/lint'
import { autofixMarkup } from '@dotgui/kit/autofix'
import { lintBoard } from '@dotgui/kit/rasterize'
import { GxError, openStore } from '../gx/doc.js'
import { success, fail, warn, c } from '../lib/ui.js'

export interface LintOptions {
  fix?: boolean
  json?: boolean
  /** Another screen of the design. */
  screen?: string
  /** A screen file by path, in a folder. */
  file?: string
  /** Show at most this many kinds of issue. */
  limit?: number
  /** Exit non-zero on errors (the CLI); false for gx, which reports and goes on. */
  exitOnError?: boolean
}

/** The same problem on many nodes reads as one line with a count. */
function grouped(issues: LintIssue[]): Array<{ issue: LintIssue; count: number }> {
  const groups = new Map<string, { issue: LintIssue; count: number }>()
  for (const issue of [...issues.filter((i) => i.level === 'error'), ...issues.filter((i) => i.level !== 'error')]) {
    const key = `${issue.level}|${issue.message.replace(/"[^"]*"/g, '"…"')}`
    const group = groups.get(key)
    if (group) group.count += 1
    else groups.set(key, { issue, count: 1 })
  }
  return [...groups.values()]
}

export function printIssues(issues: LintIssue[], limit?: number) {
  const groups = grouped(issues)
  const shown = limit === undefined ? groups : groups.slice(0, limit)
  for (const { issue, count } of shown) {
    const tag = issue.level === 'error' ? c.red('ERROR') : c.yellow('warn ')
    const loc = issue.where ? c.dim(`[${issue.where}] `) : ''
    console.log(`  ${tag}${count > 1 ? ` ×${count}` : ''} ${loc}${issue.message}${count > 1 ? c.dim(' (and others like it)') : ''}`)
  }
  if (shown.length < groups.length) console.log(c.dim(`  … +${groups.length - shown.length} more kinds; pass --limit`))
}

export async function lintDesign(file: string | undefined, opts: LintOptions = {}) {
  let opened
  try {
    opened = openStore(file, { screen: opts.screen, file: opts.file, noPreview: true })
  } catch (error) {
    if (error instanceof GxError) fail(error.message, 2)
    throw error
  }
  const { store, current } = opened!
  let markup = store.markupOf(current)

  if (opts.fix) {
    const fixed = autofixMarkup(markup)
    if (fixed.fixes.length > 0) {
      markup = fixed.xml
      store.replace(current, markup)
      await store.flush()
      if (!opts.json) { success(`autofixed ${fixed.fixes.length} issue(s)`); for (const f of fixed.fixes) console.log(`  ${c.dim('·')} ${f}`) }
    } else if (!opts.json) {
      console.log(c.dim('  nothing to autofix'))
    }
  }

  const result = lintMarkup(markup, { library: store.library(current) })
  if (!result.ran) { warn('linter not found — skipped'); return }

  // Several screens share a board (RFC-0058): overlap, half positions on the
  // other screens, x/y on the library. The open screen's half position is
  // already in its own lint.
  const multi = store.screens().length > 1
  const board: Array<LintIssue & { code: string }> = multi
    ? (await lintBoard(store.board()))
      .filter((issue) => !(issue.code === 'board-half-position' && issue.file === current))
      .map((issue) => ({ level: issue.level, where: issue.file, message: `${issue.code}: ${issue.message}`, code: issue.code }))
    : []
  const issues = [...result.issues, ...board]
  const errors = issues.filter((issue) => issue.level === 'error').length

  const label = multi ? `${current}: ` : ''
  if (opts.json) { console.log(JSON.stringify(issues, null, 2)) }
  else if (issues.length === 0) { success(`${label}lint clean${multi ? ' · board clean' : ''}`) }
  else {
    printIssues(issues, opts.limit)
    console.log(c.dim(`  ${label}${errors} error(s), ${issues.length - errors} warning(s)`))
  }

  if (errors && opts.exitOnError !== false) process.exit(1)
}
