// The command name hints are written with: `gui` in the CLI, `gx` in the
// standalone build (see main.ts). The kit's answers use the same name.
import { configure } from '@dotgui/kit/query'

export let CMD = 'gui'

export function setCommandName(name: string): void {
  CMD = name
  configure({ command: name })
}
