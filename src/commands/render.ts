import { existsSync, writeFileSync } from 'fs'
import path from 'path'
import { readPackage } from '../lib/package.js'
import { rasterize, renderLayer } from '@dotgui/kit/rasterize'
import { success, fail, info } from '../lib/ui.js'

/** `gui render` — rasterize a .gui to an image with the Rust renderer (@dotgui/render). */
export async function renderCommand(file: string, opts: { out?: string; layer?: string; screen?: string; scale?: string; padding?: string }) {
  const abs = path.isAbsolute(file) ? file : path.resolve(process.cwd(), file)
  if (!existsSync(abs)) fail(`file not found: ${file}`, 2)
  if (opts.layer) return renderLayerCommand(abs, opts)
  const pkg = readPackage(abs)

  const out = opts.out
    ? path.resolve(process.cwd(), opts.out)
    : abs.replace(/\.(gui|guix)$/i, '') + '.png'
  const format = /\.webp$/i.test(out) ? 'webp' : /\.jpe?g$/i.test(out) ? 'jpeg' : 'png'

  info('rendering…')
  const res = await rasterize(pkg, { format })
  if (!res.image) {
    if (res.reason === 'no-renderer') fail('@dotgui/render could not be loaded — reinstall @dotgui/cli', 2)
    fail(`render failed${res.error ? `: ${res.error}` : ''}`, 1)
  }
  writeFileSync(out, res.image!)
  success(`rendered ${path.relative(process.cwd(), out)}`)
}

/**
 * `gui render <design> --layer <handle|selector> [--screen s] [--scale 1]`: one
 * layer on its own, small, so an agent checks just what it changed. Prints the
 * image path and the layer's box.
 */
async function renderLayerCommand(abs: string, opts: { out?: string; layer?: string; screen?: string; scale?: string; padding?: string }) {
  const { loadDesign, serialize, resolve: resolveHandle } = await import('../gx/doc.js')
  const { queryFor } = await import('../gx/script.js')
  const ws = loadDesign(abs, { screen: opts.screen })
  const target = opts.layer!
  // A handle, or the first layer a selector finds.
  const handle = /^\d+(\.\d+)*$/.test(target) ? target : (queryFor(ws).$(target).handles()[0] ?? fail(`nothing matches ${target}`, 1))
  const el = resolveHandle(ws, handle)
  // The renderer replaces an instance with its component's body, marker and all:
  // wrap it in a col that takes its size and place, so the layout is the same.
  let marked: Element = el
  if (el.tagName === 'instance') {
    const wrapper = ws.doc.createElementNS(ws.doc.documentElement.namespaceURI, 'col')
    for (const attr of ['w', 'h', 'x', 'y', 'abs', 'constraint-h', 'constraint-v', 'min-width', 'max-width', 'min-height', 'max-height']) {
      const value = el.getAttribute(attr)
      if (value === null) continue
      wrapper.setAttribute(attr, value)
      if (['x', 'y', 'abs', 'constraint-h', 'constraint-v'].includes(attr)) el.removeAttribute(attr)
    }
    if (el.hasAttribute('w')) el.setAttribute('w', 'fill')
    if (el.hasAttribute('h')) el.setAttribute('h', 'fill')
    el.replaceWith(wrapper)
    wrapper.appendChild(el)
    marked = wrapper
  }
  marked.setAttribute('data-gui-target', '1')
  const markup = serialize(ws.doc)
  const scale = opts.scale ? Number(opts.scale) : 1
  const padding = opts.padding ? Number(opts.padding) : 8
  if (!Number.isFinite(scale) || scale <= 0) fail('--scale is a positive number, like 0.5 or 2', 2)
  const res = await renderLayer(ws.store.board(), { markup, scale, padding })
  if (!res.image) {
    if (res.reason === 'no-renderer') fail('@dotgui/render could not be loaded — reinstall @dotgui/cli', 2)
    fail(res.reason === 'not-found' ? `the renderer can't find ${target} (is it drawn?)` : `render failed${res.error ? `: ${res.error}` : ''}`, 1)
  }
  const safe = target.replace(/[^A-Za-z0-9.]+/g, '-')
  const out = opts.out ? path.resolve(process.cwd(), opts.out) : path.join(path.dirname(abs), `${path.basename(abs).replace(/\.(gui|guix)$/i, '')}-${safe}.png`)
  writeFileSync(out, res.image!)
  const b = res.bounds!
  success(`rendered ${path.relative(process.cwd(), out)} · ${target} at ${b.x},${b.y} ${b.w}×${b.h} · scale ${scale}`)
}
