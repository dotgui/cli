// Copies the element reference from dotgui/core (spec/REFERENCE.md) into
// src/gx/reference.md, which `gui spec` reads. Run from cli/: bun run sync:reference
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const core = process.env.DOTGUI_CORE ?? join(import.meta.dir, '..', '..', 'core')
const reference = readFileSync(join(core, 'spec', 'REFERENCE.md'), 'utf8')
const commit = execFileSync('git', ['-C', core, 'log', '-1', '--format=%h', '--', 'spec/REFERENCE.md'], { encoding: 'utf8' }).trim()
const header = `<!-- Copied from dotgui/core spec/REFERENCE.md at ${commit} by scripts/sync-reference.ts. Do not edit: sync again. -->\n`
writeFileSync(join(import.meta.dir, '..', 'src', 'gx', 'reference.md'), header + reference.replace(/^<!--.*?-->\n/, ''))
console.log(`reference.md: core ${commit}`)
