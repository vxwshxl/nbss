/** jpeg-js's decoder on its own (the package root also loads the encoder, which wants Node's Buffer). */
declare module "jpeg-js/lib/decoder" {
  function decode(
    data: Uint8Array,
    options: { useTArray: true; formatAsRGBA?: boolean; maxResolutionInMP?: number },
  ): { width: number; height: number; data: Uint8Array };
  export = decode;
}
