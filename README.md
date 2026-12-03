# @dotgui/cli

The command-line toolchain for the dotgui format. `gui` reads, edits, validates, renders, and packages `.gui` files — and installs the dotgui **skill** into the AI tools you already use.

```
npm i -g @dotgui/cli
gui setup
```

---

## Mental model

**`gui` does not contain an AI.** It is a fast, deterministic tool for working with `.gui` files: lint, autofix, render, package. That's it.

The *design generation* happens in **your own agent** — Claude Code, Gemini CLI, Cursor, Codex, whatever you already use. `gui setup` installs the dotgui skill into those tools, so when you ask one to "make a stocks app in gui," it knows the format, writes the markup, and calls `gui` to validate and package the result.

Why this split: a real agent — warm session, your best model, full tool-calling and vision — produces better UIs than anything a CLI could wrap around a model. So the CLI doesn't try. It owns the one thing only it can do perfectly: keep `.gui` files **valid**.

```
You ──ask──▶ your agent ──uses──▶ dotgui skill ──calls──▶ gui (this tool)
                                                            └─ lint · autofix · render · package
```

---

## What a `.gui` is

A `.gui` is a **zip package**:

```
app.gui
├── design.guix     # the markup (XML)
├── assets/         # images, SVGs
└── preview.webp    # rendered thumbnail
```

You never unzip it by hand. `gui` treats a `.gui` like a folder — read the markup, list assets, add or remove an asset — and does the unzip/rezip for you in an **ephemeral shadow directory** that is created and deleted within each command. Nothing is left on disk.

---

## Commands

### Look and edit in small steps (start here)

An agent rarely needs the whole file. These commands answer in a few lines and
change one thing at a time, so a big design never has to be read or rewritten
whole. A layer's **handle** is its path from `<gui>`, like `2.1.0` (library
nodes read `lib:2.1.0`); handles shift after inserts, moves and deletes, so look
again after one.

```bash
gui outline app.gui                    # the layer tree with handles (--depth N, or a handle to start from)
gui find app.gui 'instance[component=button]'   # CSS selector · -t "copy" text and names · -v "#3B82F6" any value
gui inspect app.gui 2.1                # one layer, tokens/styles/props resolved
gui show app.gui 2.1 --depth 2         # its markup, compact
gui map app.gui                        # the screen at a glance; screens, refs, tokens, styles, components, hardcoded
gui context app.gui "make the cards rounder"     # what one edit needs, in one answer

gui set app.gui 2.1 radius=12 fill='$surface'    # key= removes an attribute; target: handles or a selector
gui text app.gui 2.0.1 "3 items"
gui insert app.gui 2.0 '<text name="Badge" value="Sale" />'      # or --after/--before <handle>; markup on stdin with -
gui replace|delete|duplicate|move|wrap|unwrap …
gui tokenize app.gui '#6B7280' muted   # a raw colour → a token, everywhere
gui rename app.gui surface canvas      # a token, component or style, and every use
gui token app.gui primary '#1D4ED8'    # add or change a token (a library token changes in the library)
gui componentize app.gui 2.1 --name Card --also 2.2
gui apply app.gui '[{"op":"set","target":"2.1","attrs":{"radius":"12"}}, …]'   # several edits, all or nothing
gui spec radius                        # the element reference, one tag or attribute at a time
```

**Pick layers by what they are.** `find`, `set`, `text`, `delete` (or `remove`)
and `duplicate` also take filters, on this screen or `--screen all`:

```bash
gui set app.gui col --name 'Card*' radius=12          # no handle needed
gui text app.gui --name Title "Your bag"
gui find app.gui instance --of button
gui set app.gui --uses Title --screen all fill='$primary'
```

Filters: `--name`, `--text`, `--of` (component), `--uses` (a `$token` or a
style), `--fill`, `--stroke`, `--role`. Values match exactly, with `'Card*'`
wildcards, or as `'/regex/'`. Without a filter the commands work as before.

**Several steps at once: `gui run`.** A few lines of
[`@dotgui/kit/query`](https://github.com/dotgui/kit/blob/main/src/query/CHEATSHEET.md)
(jQuery for `.gui`), saved once at the end:

```bash
gui run app.gui "$('instance', { of: 'button' }).set({ radius: 12 })"
gui run app.gui "$.outline({ depth: 2 })"          # reads print their answer
gui run app.gui - <<'EOF'
const card = $('col', { name: 'Card 2' }).duplicate().set({ name: 'Card 3' })
card.find('text').eq(0).text('Hat')
card.find('text').eq(1).text('$30')
EOF
```

A selection holds the layers themselves, so an earlier step never makes a
later one hit the wrong layer, and one script can change every screen and the
library together. Only `$` is in scope (no files, no `require`). Measured on 8
everyday edits, it takes 28% fewer calls than the step-by-step commands.

Every edit is lint-checked first: **an edit that adds a lint error isn't
written**, and the errors are the answer (`--force` writes anyway). `--dry-run`
on any edit, or on `gui run`, says what would change and what lint would add,
without writing. Any command
takes `--screen <name>` for another screen of the design (`find --screen all`
searches them all). `gui outline --help` prints the full guide.

**Which design.** The first argument may be a zipped `app.gui`, a folder-form
`app.gui/`, a folder of `.guix` files, or one `.guix`. Leave it out to work on
the screen in the current folder: the only `.guix` there (besides
`library.guix`), `design.guix`, `--file <path>`, or `$GX_FILE`. A zipped `.gui`
is read in memory; an edit repacks it and redraws `preview.webp` the way
`gui write` does (`--no-preview` skips the redraw).

### What changed

```bash
gui diff app.gui HEAD          # since a commit: what a designer changed, in a few lines
gui diff app.gui main --raw    # the line diff of the markup instead
gui diff app.gui               # a zipped .gui: since HEAD · a folder: since its first edit
gui undo app.gui/              # put back the last edit (folders only)
```

```
Card: radius 8→12 · 2.1
Header: Subtitle removed
Screen: Total added · 2.4
token $primary #2563EB→#1D4ED8
new screen: Profile (profile.guix)
moved Sign up to 490, 0
```

`gui diff <ref>` reads the design at that commit from git (git must be on the
PATH; nothing else is called). The handle after `·` is where the layer is now.
A screen whose root `x`/`y` changed (its place on the package's board,
RFC-0058) reads as `moved … to x, y`, `placed … at x, y` (it had no position)
or `unplaced …` (back to auto-arranged), not as attribute edits.

**Undo** keeps a history only for the folder form (under `.gx/`, which a
folder-form `.gui` ignores). A zipped `.gui` keeps none: it is one file you
commit, a history beside it would litter the repo, and edits that would break it
are never written anyway. Its history is git: `gui diff app.gui` shows what
changed since HEAD, and `git checkout -- app.gui` puts it back.

### Read and write the whole markup

```bash
gui read  app.gui            # print the markup
gui write app.gui            # read markup from stdin → lint → repack → regenerate preview
```

`gui write` is the save step for a new design or a rewrite: it lints, **exits
non-zero with the errors** if the markup is invalid (nothing is written), and on
success repacks the zip and regenerates `preview.webp` so it always matches.
Pass `--no-preview` to skip the render for speed. To change part of an existing
design, the commands above are smaller and safer.

### Assets & preview (folder-like)

```bash
gui read app.gui --assets            # list asset names + sizes
gui read app.gui --preview           # extract preview, print a viewable path
gui read app.gui --asset hero.webp   # extract one asset, print a viewable path
gui add app.gui logo.png [as brand.png]
gui rm  app.gui assets/old.webp
gui set-preview app.gui shot.webp
```

`--preview` and `--asset` return a **file path** (in the shadow cache) so your agent can open the image with its own vision. Lists are printed as text.

### Check

```bash
gui lint app.gui            # validate a screen against its library (--screen for another; no argument: the screen here)
gui lint app.gui --fix      # apply deterministic autofix, write back
```

A design with several screens also gets the board checks (RFC-0058), against
every screen: `board-overlap` (error: two screens share area; reported on the
later file), `board-half-position` (error: a root with only one of `x`/`y`),
`board-position-on-library` (warning: `x`/`y` on the library's root). Overlap
needs each screen's rendered height, so these draw every screen. In `--json`
they carry `where` (the file) and `code`. Edits never write an overlap: moving a
screen's root onto another screen is refused, like an edit that adds a lint error.

### View

```bash
gui render app.gui -o out.png   # rasterize to an image (PNG/WEBP/JPEG by extension)
gui open   app.gui              # open in the dotgui viewer
```

`render` (and the preview that `gui write` regenerates) draws with the dotgui
renderer — Rust, compiled to WebAssembly, installed with the CLI. No browser. It
reads your installed fonts and fetches Google fonts and remote images. If a
document cannot be drawn, `render` says why and `gui write` simply skips the
preview rather than blocking the save.

### Inspect

```bash
gui info app.gui            # name, platform, asset list, dimensions
```

### Packaging (for humans — agents never need these)

```bash
gui pack   ./my-design app.gui   # a markup+assets folder → .gui
gui unpack app.gui ./my-design   # .gui → a real folder you can edit
```

### Setup

```bash
gui setup                   # install the skill into detected agents + allowlist `gui`
gui skill where             # show where the skill is installed
gui skill update            # refresh the skill after an upgrade
gui --version
gui help
```

---

## `gui setup`

Run once after install. It:

1. Detects installed agents (Claude Code, Gemini CLI / Antigravity, …).
2. Installs the dotgui skill into each one's discovery location (e.g. `~/.claude/skills/dotgui/`, the global Gemini skills dir).
3. Allowlists the `gui` command so the agent runs it **without permission prompts**.

It asks for one confirmation; it does not write anything silently. For agents without a skill model, it prints the snippet to add manually.

After setup, ask any of those tools for a UI "in gui" and it builds it — picking the skill automatically.

---

## Behaviors

- **Ephemeral shadow dir** — every asset/markup command unzips → changes → rezips → **deletes** the working dir before exiting. No leftover folders.
- **Self-cleaning** — the shadow dir lives in one fixed cache (`~/.cache/dotgui/`); on startup `gui` sweeps any stray dir older than a few hours, so a crashed command can't litter your filesystem.
- **Lint gates everything** — `write`, `pack` and every edit command lint before committing. Invalid markup never gets packaged; the command exits non-zero with structured errors.
- **Preview stays in sync** — `gui write` and every edit of a zipped `.gui` redraw `preview.webp`: lossy WebP at quality 80, 2×, at most 1600 px wide (kit's `previewImage`), so a phone screen's preview is tens of KB, not hundreds.

---

## Conventions

| Flag | Meaning |
|------|---------|
| `--json` | machine-readable output and errors (for agents) |
| `--fix` | apply deterministic autofix and write back |
| `-o, --out <path>` | output path |
| `--no-preview` | skip preview regeneration on write |
| `--quiet` | suppress non-essential output |

**Exit codes:** `0` success · `1` lint/validation error · `2` bad input or missing file · `3` user cancelled.

---

## Roadmap

- `gui mount app.gui` — a live folder that auto-syncs back into the zip (the only persistent mode; cleans up on unmount).
- `gui pull <figma-url>` / `gui push app.gui <figma-url>` — Figma round-trip.

## Releasing

Bump `version` in `package.json`, publish to npm, then release that same version. Tag that version and push the tag:

```sh
git tag -a vX.Y.Z -m "One-sentence summary of what changed.

Details…" && git push origin vX.Y.Z
```

The tag push runs [`.github/workflows/release.yml`](.github/workflows/release.yml),
which creates a GitHub Release titled `@dotgui/cli X.Y.Z` with the tag message as its notes
(`Co-Authored-By:` lines dropped; a lightweight tag uses the commit message).
Keep the first paragraph to one plain-English sentence: the dotgui.org release
banner shows the Release title plus that sentence. Tags containing `-`
(`v1.0.0-beta.1`) become prereleases, and a tag that already has a Release is
left alone.
