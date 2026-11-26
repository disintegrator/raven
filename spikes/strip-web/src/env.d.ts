// build.mjs resolves `gram:<path>` against the scratch gram clone and embeds the file as text.
declare module "gram:*" {
  const text: string;
  export default text;
}
