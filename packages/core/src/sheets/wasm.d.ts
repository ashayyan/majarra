/** The calculator's program, put in the worker's file as bytes when that is built. */
declare module '@ironcalc/wasm/wasm_bg.wasm' {
  const bytes: Uint8Array;
  export default bytes;
}
