declare module '*.woff2' {
  const data: Uint8Array<ArrayBuffer>;
  export default data;
}
/** Знак, уже нарисованный в PNG при сборке. */
declare module '*.svg' {
  const png: Uint8Array<ArrayBuffer>;
  export default png;
}
