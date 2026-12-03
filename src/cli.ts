#!/usr/bin/env node
import { Command } from 'commander'
import { sweepCache } from './lib/package.js'
import {
  readCommand, writeCommand, lintCommand,
  addCommand, rmCommand, setPreviewCommand,
  infoCommand, packCommand, unpackCommand,
} from './commands/ops.js'
import { openCommand } from './commands/open.js'
import { renderCommand } from './commands/render.js'
import { setupCommand, skillCommand } from './commands/setup.js'
import { version as VERSION } from '../package.json'
import { GX_COMMANDS, gxCommand, GX_HELP } from './commands/gx.js'

// Best-effort cleanup of any stray extract dirs from a crashed run.
sweepCache()

// The fine-grained look-and-edit commands (Popover's gx) parse their own
// arguments (handles, key=value pairs, markup on stdin), so they skip commander.
const [, , first] = process.argv
if (first && GX_COMMANDS.has(first)) {
  await gxCommand(process.argv.slice(2))
  process.exit(process.exitCode ?? 0)
}

const program = new Command()
program
  .name('gui')
  .description('dotgui toolchain — read, edit, lint, render, and package .gui files')
  .version(VERSION, '-v, --version')

program.addHelpText('after', GX_HELP)

// ── Edit markup ──────────────────────────────────────────────────────────────
program
  .command('read <file>')
  .description('print the whole markup (or --assets / --preview / --asset); to look at a part, use outline/find/show')
  .option('--assets', 'list asset names and sizes')
  .option('--preview', 'extract the preview, print a viewable path')
  .option('--asset <name>', 'extract one asset, print a viewable path')
  .option('--json', 'machine-readable output')
  .action((file, opts) => readCommand(file, opts))

program
  .command('write <file>')
  .description('read markup from stdin → lint → repack (throws on lint error)')
  .option('--no-preview', 'skip preview regeneration')
  .option('--json', 'machine-readable output')
  .action((file, opts) => writeCommand(file, opts))

// ── Check ──────────────────────────────────────────────────────────────────--
program
  .command('lint [design]')
  .description('validate a screen against its library (non-zero exit on errors); no design: the screen in this folder')
  .option('--fix', 'apply deterministic autofix and write back')
  .option('--screen <name>', 'another screen of the design')
  .option('--limit <n>', 'show at most n kinds of issue')
  .option('--json', 'machine-readable output')
  .action((file, opts) => lintCommand(file, opts))

// ── Assets & preview ─────────────────────────────────────────────────────────
program
  .command('add <file> <asset> [as] [name]')
  .description('add an asset (use: gui add app.gui logo.png as brand.png)')
  .action((file, asset, _as, name) => addCommand(file, asset, name))

program
  .command('rm <file> <name>')
  .description('remove an asset')
  .action((file, name) => rmCommand(file, name))

program
  .command('set-preview <file> <image>')
  .description('replace the preview')
  .action((file, image) => setPreviewCommand(file, image))

// ── Inspect / view ───────────────────────────────────────────────────────────
program
  .command('info <file>')
  .description('name, root canvas, asset list, preview')
  .option('--json', 'machine-readable output')
  .action((file, opts) => infoCommand(file, opts))

program
  .command('render <file>')
  .description('rasterize to an image; --layer <handle|selector> draws one layer on its own')
  .option('-o, --out <path>', 'output image path')
  .option('--layer <target>', 'one layer: a handle (2.1) or a selector')
  .option('--screen <name>', 'the screen the layer is on')
  .option('--scale <n>', 'device pixels per pixel (default 1 for a layer)')
  .option('--padding <n>', 'pixels around the layer (default 8)')
  .action((file, opts) => renderCommand(file, opts))

program
  .command('open <file>')
  .description('open in the dotgui viewer')
  .action((file) => openCommand(file))

// ── Packaging (humans) ───────────────────────────────────────────────────────
program
  .command('pack <dir> <file>')
  .description('bundle a markup+assets folder into a .gui')
  .action((dir, file) => packCommand(dir, file))

program
  .command('unpack <file> <dir>')
  .description('extract a .gui into a folder')
  .action((file, dir) => unpackCommand(file, dir))

// ── Setup ──────────────────────────────────────────────────────────────────--
program
  .command('setup')
  .description('install the dotgui skill into detected agents + allowlist `gui`')
  .action(() => setupCommand())

program
  .command('skill [sub]')
  .description('skill management: where | update')
  .action((sub) => skillCommand(sub))

program.parseAsync()
