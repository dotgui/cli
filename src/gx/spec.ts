// `gx spec`: the element reference a slice at a time, so the agent's prompt
// can carry just the how-to and look up a tag or an attribute when it needs one.
import { CMD } from './name'
import reference from './reference.md' with { type: 'text' }

interface Section {
  name: string
  kind: string
  text: string
}

function sections(): Section[] {
  const list: Section[] = []
  const parts = reference.split(/^(?=##+ )/m)
  for (const part of parts) {
    const heading = part.match(/^(##+) (.+?)(?: <sup>(\w+)<\/sup>)?\s*$/m)
    if (!heading) continue
    // A ## heading only groups the ### sections under it, unless it has a table of its own.
    const grouping = heading[1] === '##' && !/^\| /m.test(part.split(/^### /m)[0])
    list.push({ name: heading[2].trim(), kind: heading[3] ?? (grouping ? 'group' : 'section'), text: part.split(/^(?=### )/m)[0].trim() })
  }
  return list
}

export function specCommand(query?: string): string[] {
  const all = sections()
  if (!query) {
    const named = all.filter((section) => section.kind !== 'group' && section.name !== 'Contents')
    return [
      `sections: ${named.map((section) => section.name).join(', ')}`,
      `${CMD} spec <tag or section> for one; ${CMD} spec <attribute> for that attribute on every tag`,
    ]
  }
  const wanted = query.toLowerCase().replace(/^<|\/?>$/g, '')
  const section = all.find((item) => item.kind !== 'group' && item.name.toLowerCase() === wanted)
  if (section) return [section.text]
  // An attribute: its table rows, each with the tags that share it.
  const byRow = new Map<string, string[]>()
  for (const item of all) {
    for (const line of item.text.split('\n')) {
      if (line.startsWith(`| \`${wanted}\``)) byRow.set(line, [...(byRow.get(line) ?? []), item.name])
    }
  }
  const rows = [...byRow].map(([line, tags]) => `${tags.join(', ')}: ${line}`)
  if (rows.length) return rows.length > 25 ? [...rows.slice(0, 25), `… +${rows.length - 25} more`] : rows
  const near = all.filter((item) => item.name.toLowerCase().includes(wanted)).map((item) => item.name)
  return [`nothing in the reference named ${query}${near.length ? `; did you mean ${near.join(', ')}?` : ''} (${CMD} spec lists every section)`]
}
