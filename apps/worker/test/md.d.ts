// Markdown docs are imported as text (`?raw`).
declare module '*.md?raw' {
  const text: string;
  export default text;
}
