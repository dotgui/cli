# gui — reference for agents

`gui` reads, changes and checks `.gui` designs. It has no AI; you decide, it counts and edits. `<design>` is `app.gui` (zipped), a folder-form `.gui`, a folder of `.guix`, or one `.guix`. Leave it out to use the screen in this folder.

## Start with the whole design
```
gui map <design> --design          every screen in a line, navigation, components, repeats (~60 lines)
gui audit <design>                 problems on every screen, each with an id, where, and a fix
gui similar <design>               repeated layouts → the component each would become
gui values <design>                colours, type, spacing by how they're used; contrast
gui flows <design> · gui landmarks <design>     top-level vs deeper screens; header/back/tab bar
```
Everything ends with `covered N of N screens`. Never treat one screen as the design.

## Look
```
gui outline <design> [handle] [--depth N] [--screen all]
gui find <design> [kind|css] --name 'Card*' --text … --of button --uses '$primary' --fill … --role … [--within all|<screen>|<handle>] [--count|--json]
gui show|inspect <design> <handle>      markup · values with tokens and props resolved
gui components|refs <design> [name]     every screen by default
gui tokens|styles|hardcoded <design> [--screen all]
gui context <design> "<request>" [--all-screens]
gui spec <tag|attribute>                the format, one part at a time
```
Handles like `2.1.0` are positions: they shift after a change, so look again, or select by name.

## Change one thing
```
gui set <design> [kind|css|handle] [filters] key=value…      key= removes
gui text <design> [target] [filters] "words"
gui remove|duplicate <design> [target] [filters]
gui insert <design> <parent> '<markup>' · replace · move · wrap · unwrap
gui token <design> <name> <value> · gui rename <design> <old> <new>
```
Filters match exactly (ignoring case), `'Card*'`, or `'/re/'`. Add `--within all` for every screen. A change that matches nothing fails and says what's there.

## Change several things: `gui run`
```
gui run <design> - <<'EOF'
const card = $('col', { name: 'Card 2' }).duplicate().set({ name: 'Card 3' })
card.find('text').eq(0).text('Hat')
$('text', { uses: 'Title', within: 'all' }).set({ fill: '$primary' })
EOF
```
`$(kind|css, { name, text, of, props, uses, fill, stroke, role, has, within, where })`, then `.find .children .parent .closest .next .prev .filter .not .first .last .eq .end`; read with `.count .attr .value .text .handles .info .markup .inspect`; change with `.set .text .remove .duplicate .append .prepend .before .after .appendTo .prependTo .replaceWith .wrap .unwrap .tokenize .componentize .swap`; design-wide `$.token $.rename $.tokenize $.promote $.autoTokenize $.screen(name)`; questions `$.audit() $.similar() $.values() $.flows() $.map({ design: true })`. One save at the end, all or nothing.

## Design system
```
gui componentize <design> repeat:<id> --name "Card"     a group from gui similar, across screens (→ library)
gui componentize <design> <handle> --name X --also <h>,<h>
gui swap <design> <target|repeat:id> --component <id>   hand-built copies → instances, content as props
gui promote <design> <component|$token|style>           into the library, with what it uses
gui tokenize <design> --auto [--near 24]                raw colours → the tokens that have them
gui screen <design> add <name> [--from <screen>] · duplicate · rename · delete
```

## Components
```
gui prop <design> <component>                      its props · add <name> --target <sel> [--bind fill] · rename <old> <new> · remove <name>
gui props <design> [target] label="Pay"            an instance's props, by real names only
gui variants <design> <component> state=default,disabled size=m,l [--looks '{"state=disabled":{"fill":"$grey"}}']
gui variant <design> [target] state=disabled       switch instances by option
gui set|text|find <design> --component <id> …      inside a component's body (library ones too): every instance follows
gui icons <design> <svg|folder> --color $ink       SVGs → library icon components; place <instance component="icon-x" color="…" />
```
In `gui run`: `$.component('card').find('text').set(…)`, `.addProp(name, target, { bind })`, `.renameProp`, `.removeProp`, `.variants(options, looks)`; on instances `.props({ … })` and `.variant({ state })`.

## Build a screen with the design system
1. **Look first:** `gui map <design> --design`, `gui components <design>`, `gui tokens <design> --screen all`.
2. **Resolve the needs:** `gui resolve <design> "header, flight card, primary button, tab bar"` → matched (use it), possible (look at the candidates), missing (built by hand already: componentize it; else build it with the role it names).
3. **Build from instances and tokens:** `gui screen <design> add <name>`, then `gui insert` / `gui run` with `<instance component="…" prop="…">`. A wrong component or prop name fails and lists the real ones: no look-alikes, no raw values where a token exists.
4. **Missing parts:** build only what the system lacks, give it its `role`, and name it in your reply as missing. Never fake a component.
5. **Check:** `gui audit <design> --screen <name>` (look-alikes, raw values, contrast) and `gui render <design> --layer <handle> --screen <name>` for what you changed. Fix, check again, at most three rounds.

**"What could be components?"**
1. `gui audit <design> --only repeats` (or `gui similar`): every repeated layout on every screen, biggest saving first, each with an id.
2. Pick the ones that are one thing (a tab bar, a card, a button); skip trivial ones (a lone text and icon). `gui similar <handle>` shows a group's props, variants, options and drift.
3. `gui componentize <design> repeat:<id> --name "Card"`, or `gui swap <design> repeat:<id> --component card` when it copies a component that exists. Only copies built the same change; near copies (optional layers) are named in the answer: match them first, or leave them.
4. `gui audit <design> --check repeats:<id> …` exits 0 when they're done. Say which groups you left, and why.

## Check and keep
```
gui audit <design> --check [ids…]       exits 1 while those findings (or any error) remain
gui lint <design> [--fix]
gui diff <design> [<git ref> | --since <checkpoint>] [--raw]
gui checkpoint <design> [name] · gui checkpoints <design> · gui restore <design> <name>
gui undo <design>                       a folder's last edit
```
`--dry-run` on any edit says what would change and what lint would add. Every edit is lint-checked; one that adds an error isn't written (`--force` writes anyway).

## Rules
- Cover every screen when the request is about consistency (`--within all`, `audit`, `similar`).
- Finish with a check: `gui audit --check <ids>` exits 0, or say what's left and why.
- Use the system: components, tokens and styles before raw values; don't hand-build what a component exists for.
- One command that does the job beats five looks.
