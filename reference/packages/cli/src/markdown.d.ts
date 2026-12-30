// A Markdown file imported as its text (`with { type: 'text' }`): Bun reads it, and builds it into a binary.
declare module '*.md' {
  const text: string;
  export default text;
}
