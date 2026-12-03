// gx: the same commands as `gui outline|find|set|…`, built standalone
// (`bun run build:gx`) for running in a design's folder. Hints it prints say
// `gx …`; `gx check` and `gx lint` lint the open screen. Popover's design agent
// has its own small gx (popover/tools/gx) over the same @dotgui/kit commands.
import { setCommandName } from './name'
import { main } from './run'
import { lintDesign } from '../commands/lint'

setCommandName('gx')
const argv = process.argv.slice(2)
if (argv[0] === 'check' || argv[0] === 'lint') {
  const screen = argv.indexOf('--screen')
  const limit = argv.indexOf('--limit')
  await lintDesign(undefined, {
    screen: screen >= 0 ? argv[screen + 1] : undefined,
    file: argv.indexOf('--file') >= 0 ? argv[argv.indexOf('--file') + 1] : undefined,
    limit: limit >= 0 ? Number(argv[limit + 1]) : 15,
    exitOnError: false,
  })
} else {
  await main(argv)
}
