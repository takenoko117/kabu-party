declare module 'jsfxr' {
  interface SfxrWave {
    dataURI: string;
  }
  export const sfxr: {
    toWave(def: Record<string, number>): SfxrWave;
  };
}
