// The command name hints are written with: `gui` in the CLI, `gx` in the
// standalone build Popover's design agent runs (see main.ts).
export let CMD = 'gui'

export function setCommandName(name: string): void {
  CMD = name
}
