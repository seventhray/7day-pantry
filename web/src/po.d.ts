// A language's texts (languages/*.po). The build makes a script of each: scripts/po.ts.
declare module "*.po" {
  const words: import("./words.ts").Words;
  export default words;
  export const form: import("./words.ts").Forms;
}
