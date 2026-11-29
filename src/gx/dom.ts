// A DOM for Node, so the edit commands can use @dotgui/kit/edit (written
// against a standards DOM) and CSS selectors. DOMParser stays off globalThis
// so the kit's linter keeps its strict xmldom parser.
import { Window } from 'happy-dom'

const window = new Window()

export const DOMParser = window.DOMParser as unknown as typeof globalThis.DOMParser
export const XMLSerializer = window.XMLSerializer as unknown as typeof globalThis.XMLSerializer
