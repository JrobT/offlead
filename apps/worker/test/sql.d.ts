// SQL fixtures are imported as text (`?raw`).
declare module '*.sql?raw' {
  const sql: string;
  export default sql;
}
