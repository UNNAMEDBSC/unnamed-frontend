/**
 * Real Phase 1 adapter layer (BSC testnet only):
 * - config: env-driven endpoints/addresses, no mock/mainnet mode
 * - abi: PrivacyPool ABI aligned with phase1/contracts/PrivacyPool.abi.json
 * - chain: RPC pool reads + indexer market data with RPC event-scan fallback
 * - notes: local note storage, Merkle tree, PBKDF2+AES-GCM encrypted backup
 * - prover: lazy snarkjs proving, multi-relayer submit, factory create
 * - relay: multi-relayer failover client (port of phase1/services/relay-client.js)
 */
export * from './config';
export * from './abi';
export * from './chain';
export * from './notes';
export * from './prover';
export * from './relay';
