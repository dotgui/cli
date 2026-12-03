// A DOM for Node, so the kit's queries and edits (written against a standards
// DOM, with CSS selectors) run here. Given to @dotgui/kit/query rather than put
// on globalThis, so the kit's linter keeps its strict xmldom parser.
import { Window } from 'happy-dom'
import { configure } from '@dotgui/kit/query'

const window = new Window()

export const DOMParser = window.DOMParser as unknown as typeof globalThis.DOMParser
export const XMLSerializer = window.XMLSerializer as unknown as typeof globalThis.XMLSerializer

configure({ dom: { DOMParser, XMLSerializer } })
