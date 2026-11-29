// Markdown imported as text (bun's `with { type: 'text' }`).
declare module '*.md' {
  const text: string
  export default text
}
