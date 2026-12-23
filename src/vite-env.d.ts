/// <reference types="vite/client" />

declare module 'snarkjs' {
  export const groth16: {
    fullProve: (
      input: Record<string, string | string[]>,
      wasm: Uint8Array | string,
      zkey: Uint8Array | string
    ) => Promise<{ proof: unknown; publicSignals: string[] }>;
    exportSolidityCallData: (proof: unknown, publicSignals: string[]) => Promise<string>;
  };
}
