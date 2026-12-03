/**
 * The fine-grained commands, flat on `gui`: look (outline, find, show,
 * inspect, …), edit (set, text, insert, …), diff and undo. Ported from
 * Popover's gx; the runner lives in src/gx/, `gui run` in src/gx/script.ts. Loaded only when one of them
 * runs, since it brings a DOM (happy-dom) for CSS selectors.
 */
export const GX_COMMANDS = new Set([
  'map', 'screens', 'outline', 'find', 'show', 'inspect', 'refs', 'tokens', 'styles', 'components', 'hardcoded', 'context', 'spec',
  'set', 'text', 'replace', 'insert', 'delete', 'remove', 'duplicate', 'move', 'wrap', 'unwrap', 'tokenize', 'rename', 'token', 'componentize', 'apply',
  'run', 'audit', 'similar', 'values', 'landmarks', 'flows', 'promote', 'swap', 'screen', 'props', 'prop', 'variants', 'variant', 'resolve', 'icons', 'checkpoint', 'checkpoints', 'restore', 'commands', 'reference',
  'diff', 'undo',
])

export const GX_HELP = `
Look and edit in small steps (handles like 4.0.2 are layer paths; full guide: gui outline --help):
  look   gui map|screens|outline|find|show|inspect|refs|tokens|styles|components|hardcoded|context <design> …
  edit   gui set|text|replace|insert|delete|duplicate|move|wrap|unwrap|tokenize|rename|token|componentize|apply <design> …
         filters pick layers by what they are: gui set app.gui col --name 'Card*' radius=12   (--of --text --uses --fill --role)
  run    gui run <design> "<query>"   several steps in one go: $('col', { name: 'Card 2' }).duplicate()…   (script on stdin with -)
  similar gui similar <design> [handle] [--min-uses N] [--json]   repeated layouts → the component each would become
  values  gui values <design> [--only colours,type,spacing] [--json]   every value by how it's used, contrast on what it sits on
  design gui map <design> --design   the whole design in about 60 lines: screens, navigation, components, repeats
  nav    gui landmarks <design> · gui flows <design>   header, back, tab bar per screen; top-level vs deeper screens
  system gui promote <design> <name> · gui swap <design> <target> --component X · gui componentize <design> repeat:<id> --name X
         gui tokenize <design> --auto [--near 24]   library, look-alikes onto components, a similar group into one component, raw colours into tokens
  build  gui resolve <design> "header, flight card, primary button"   what to use for each need, or what's missing · gui audit <design> --screen <name>: one screen's adherence
  icons  gui icons <design> <svg|folder>… [--color $ink] [--size 24]   SVGs → library icon components (colour as a token and a prop)
  comps  gui props <design> [target] label="Pay" · gui prop <design> <component> add|rename|remove … · gui variants <design> <component> state=default,disabled [--looks json]
         gui variant <design> [target] state=disabled · --component <id> on set/text/find/… edits inside that component's body
  screen gui screen <design> add <name> [--from <screen>] [--size 390x844] · duplicate <screen> <name> · rename <screen> <name> · delete <screen>
  audit  gui audit <design> [--only values,drift,a11y,nav,repeats,tokens,components] [--json]   every screen; --check [ids] fails while they remain
  keep   gui checkpoint <design> [name] · gui checkpoints · gui restore <design> <name> · gui diff <design> --since <name>
  agents gui reference (the cheat sheet for prompts) · gui commands [--read-only|--writes|--json]
  check  gui lint <design>   gui diff <design> [<git ref>]   gui undo <design>
  format gui spec [tag|attribute]
  <design> is app.gui, a folder-form .gui, a folder of .guix files, or a .guix; left out, the screen in this folder.
`

export async function gxCommand(argv: string[]): Promise<void> {
  const { main } = await import('../gx/run.js')
  await main(argv)
}
