// Type declarations for static asset imports (Bun's `with { type: "text" }`).
declare module "*.txt" {
  const content: string;
  export default content;
}
declare module "*.css" {
  const content: string;
  export default content;
}
declare module "*.js" {
  const content: string;
  export default content;
}
