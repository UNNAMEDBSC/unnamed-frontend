/**
 * Pool ABIs (phase3). Groth16 proofs are flattened uint256[16] =
 * [pA(4), pB(8), pC(4)] (BLS12-381 Fp2 points as exported by snarkjs
 * exportSolidityCallData).
 *
 * Platform pool swap public signals (9): [root, nullifierHash, assetIn,
 * amountX, changeCommitment, outOriginCommit, tradeParamsHash, miningTag,
 * miningEpoch]. Standard (factory) pool swap public signals (7): the same
 * first seven. Withdraw public signals (5) on both kinds.
 * Views that revert surface as empty state in the UI, never placeholders.
 *
 * NOT wired to any UI flow: deposits/withdrawals/trades all run on
 * the ShieldRouter (adapters/shieldRouter.ts). This file is kept only
 * for the retired launchpad modules (chain.ts/prover.ts), which no
 * page imports for money movement.
 */
const COMMON_POOL_ABI = [
  'function deposit(uint256 ownerId, uint256 blinding) payable returns (uint256 commitment)',
  'function withdraw(uint256[16] proof, uint256[5] publicSignals, address recipient, uint256 amountW)',
  'function quoteBuy(uint256 dx) view returns (uint256 dy)',
  'function quoteSell(uint256 dy) view returns (uint256 netOut)',
  'function cumulativeVolume() view returns (uint256)',
  'function executeAirdropBuyback() returns (uint256 coinsToReserve)',
  'function maxDepositPerTx() view returns (uint256)',
  'function maxBnbNoteOutstanding() view returns (uint256)',
  'function price() view returns (uint256)',
  'function nextIndex() view returns (uint256)',
  'function currentRoot() view returns (uint256)',
  'function realBnbReserve() view returns (uint256)',
  'function tokenReserve() view returns (uint256)',
  'function virtualBnbReserve() view returns (uint256)',
  'function curveBnb() view returns (uint256)',
  'function bnbNoteOutstanding() view returns (uint256)',
  'function depositsPaused() view returns (bool)',
  'function nullifierUsed(uint256) view returns (bool)',
  'function TOTAL_SUPPLY() view returns (uint256)',
  'function totalSupply() view returns (uint256)',
  'function circulatingSupply() view returns (uint256)',
  // Protocol revenue buckets + buyback/airdrop/burn totals (PoolBase).
  'function protocolBuckets() view returns (uint256 dev, uint256 relayer, uint256 airdrop, uint256 buyback)',
  'function feeBucketDev() view returns (uint256)',
  'function feeBucketRelayer() view returns (uint256)',
  'function feeBucketAirdrop() view returns (uint256)',
  'function feeBucketBuyback() view returns (uint256)',
  'function totalProtocolFees() view returns (uint256)',
  'function totalBurned() view returns (uint256)',
  'function airdropReserve() view returns (uint256)',
  'function totalAirdropDistributed() view returns (uint256)',
  'function quoteAirdropReward(uint256 fee) view returns (uint256)',
  'event Deposit(uint256 indexed index, uint256 commitment, uint256 amount, address indexed depositor)',
  'event NoteMinted(uint256 indexed index, uint256 commitment)',
  'event Trade(uint256 assetIn, uint256 amountX, uint256 assetOut, uint256 amountY, uint256 fee, uint256 tax, uint256 priceAfter, uint256 timestamp)',
  'event Withdraw(address indexed recipient, uint256 amountW, uint256 fee)',
  'event FeeSplit(uint8 source, uint256 fee, uint256 dev, uint256 relayer, uint256 airdrop, uint256 buyback)',
  'event AirdropBuyback(uint256 bnbSpent, uint256 coinsToReserve, uint256 airdropReserveAfter)',
  'event AirdropReward(uint256 amount, uint256 airdropReserveAfter)',
  'event DepositsPaused(bool paused)',
  'error BucketBelowThreshold()',
  'error VolumeBelowThreshold()',
  'error DepositExceedsPerTxCap()',
  'error DepositExceedsPoolCap()',
  'error DepositsArePaused()',
  'error SlippageExceeded()',
  'error InvalidProof()',
  'error NullifierUsed()',
  'error UnknownRoot()',
  'error ZeroAmount()',
] as const;

export const POOL_ABI = [
  'function swap(uint256[16] proof, uint256[9] publicSignals, uint256 assetOut, uint256 minAmountOut, uint256 outOwnerId, uint256 outBlinding) returns (uint256 amountY)',
  // Platform coin: 800M curve + 200M incentive pool (trade-mining).
  'function incentiveRemaining() view returns (uint256)',
  'function incentiveDistributed() view returns (uint256)',
  'function incentiveReserveRemaining() view returns (uint256)',
  'function dailyReleased(uint256 epoch) view returns (uint256)',
  'function originDailyClaimed(uint256 miningTag) view returns (uint256)',
  'function currentMiningEpoch() view returns (uint256)',
  'function quoteMiningReward(uint256 fee, uint256 miningTag) view returns (uint256)',
  'function totalBuybackBurned() view returns (uint256)',
  'function executeBuybackBurn() returns (uint256 coinsBurned)',
  'event MiningReward(uint256 indexed miningTag, uint256 reward, uint256 epoch)',
  'event BuybackBurn(uint256 bnbSpent, uint256 coinsBurned, uint256 totalBurnedAfter)',
  ...COMMON_POOL_ABI,
] as const;

/** StandardPool clone ABI (factory-created user coins, optional coin tax). */
export const STANDARD_POOL_ABI = [
  'function swap(uint256[16] proof, uint256[7] publicSignals, uint256 assetOut, uint256 minAmountOut, uint256 outOwnerId, uint256 outBlinding) returns (uint256 amountY)',
  'function creator() view returns (address)',
  'function createdAt() view returns (uint256)',
  'function taxBps() view returns (uint256)',
  'function taxCreatorBps() view returns (uint256)',
  'function taxBurnBps() view returns (uint256)',
  'function taxDividendBps() view returns (uint256)',
  'function taxLiquidityBps() view returns (uint256)',
  'function taxConfig() view returns (uint256 taxBps, uint256 creatorBps, uint256 burnBps, uint256 dividendBps, uint256 liquidityBps, uint256 creatorNoteOwnerId)',
  'function totalTaxCollected() view returns (uint256)',
  'function dividendReserve() view returns (uint256)',
  'function totalDividendClaimed() view returns (uint256)',
  'function quoteDividend(uint256 holding) view returns (uint256)',
  'function quoteBuyDetailed(uint256 dx) view returns (uint256 dyNet, uint256 fee, uint256 tax)',
  'function quoteSellDetailed(uint256 dy) view returns (uint256 netOut, uint256 fee, uint256 tax)',
  'function claimDividend(uint256[16] proof, uint256[6] publicSignals, uint256 outOwnerId, uint256 outBlinding) returns (uint256 claim)',
  'function currentDividendEpoch() view returns (uint256)',
  'function sweepBuybackToPlatform() returns (uint256 amount)',
  'event TaxCollected(uint256 taxAmount, uint256 creatorShare, uint256 burnShare, uint256 dividendShare, uint256 liquidityShare)',
  'event CreatorTaxNote(uint256 indexed leafIndex, uint256 commitment, uint256 amount, uint256 taxNoteIndex)',
  'event DividendClaimed(uint256 indexed dividendTag, uint256 holding, uint256 claim, uint256 leafIndex)',
  'error DividendAlreadyClaimed()',
  'error DividendClaimZero()',
  'error DividendEpochMismatch()',
  'error HoldingTooSmall()',
  'error NoDividendReserve()',
  'error InvalidTaxConfig()',
  ...COMMON_POOL_ABI,
] as const;

/** CoinFactory ABI (phase3): tuple create params + registry with
 *  avatar / socials / tax config per coin. */
export const FACTORY_ABI = [
  'function createCoin(tuple(string name, string symbol, string metadataURI, string avatar, string socials, uint256 taxBps, uint256 taxCreatorBps, uint256 taxBurnBps, uint256 taxDividendBps, uint256 taxLiquidityBps, uint256 creatorNoteOwnerId) p) returns (address pool)',
  'function coinCount() view returns (uint256)',
  'function getCoin(uint256 index) view returns (tuple(address pool, address creator, string name, string symbol, string metadataURI, string avatar, string socials, uint256 taxBps, uint256 taxCreatorBps, uint256 taxBurnBps, uint256 taxDividendBps, uint256 taxLiquidityBps, uint256 creatorNoteOwnerId, uint256 createdAt))',
  'function getCoins(uint256 offset, uint256 limit) view returns (tuple(address pool, address creator, string name, string symbol, string metadataURI, string avatar, string socials, uint256 taxBps, uint256 taxCreatorBps, uint256 taxBurnBps, uint256 taxDividendBps, uint256 taxLiquidityBps, uint256 creatorNoteOwnerId, uint256 createdAt)[])',
  'function isCoin(address pool) view returns (bool)',
  'function coinIndexOf(address pool) view returns (uint256)',
  'event CoinCreated(uint256 indexed index, address indexed pool, address indexed creator, string name, string symbol, uint256 taxBps)',
] as const;
