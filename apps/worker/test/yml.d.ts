// YAML configs are imported as text (`?raw`).
declare module '*.yml?raw' {
  const text: string;
  export default text;
}
