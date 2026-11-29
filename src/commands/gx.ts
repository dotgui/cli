/**
 * The fine-grained commands, flat on `gui`: look (outline, find, show,
 * inspect, …), edit (set, text, insert, …), diff and undo. Ported from
 * Popover's gx; the runner lives in src/gx/. Loaded only when one of them
 * runs, since it brings a DOM (happy-dom) for CSS selectors.
 */
export const GX_COMMANDS = new Set([
  'map', 'screens', 'outline', 'find', 'show', 'inspect', 'refs', 'tokens', 'styles', 'components', 'hardcoded', 'context', 'spec',
  'set', 'text', 'replace', 'insert', 'delete', 'duplicate', 'move', 'wrap', 'unwrap', 'tokenize', 'rename', 'token', 'componentize', 'apply',
  'diff', 'undo',
])

export const GX_HELP = `
Look and edit in small steps (handles like 4.0.2 are layer paths; full guide: gui outline --help):
  look   gui map|screens|outline|find|show|inspect|refs|tokens|styles|components|hardcoded|context <design> …
  edit   gui set|text|replace|insert|delete|duplicate|move|wrap|unwrap|tokenize|rename|token|componentize|apply <design> …
  check  gui lint <design>   gui diff <design> [<git ref>]   gui undo <design>
  format gui spec [tag|attribute]
  <design> is app.gui, a folder-form .gui, a folder of .guix files, or a .guix; left out, the screen in this folder.
`

export async function gxCommand(argv: string[]): Promise<void> {
  const { main } = await import('../gx/run.js')
  await main(argv)
}
