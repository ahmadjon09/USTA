/** Minimal typings for the UTIF TIFF decoder (no bundled types). */
declare module 'utif' {
  export interface UtifIfd {
    width: number;
    height: number;
    data?: Uint8Array;
    [key: string]: unknown;
  }
  const UTIF: {
    decode(buffer: ArrayBuffer): UtifIfd[];
    decodeImage(buffer: ArrayBuffer, ifd: UtifIfd): void;
    toRGBA8(ifd: UtifIfd): Uint8Array;
  };
  export default UTIF;
}
