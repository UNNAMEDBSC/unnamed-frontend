/**
 * flap pair (quote) assets selectable at token creation — REAL LIST.
 *
 * Source: ~/workspace/privacy-meme-launchpad/flap配对资产清单-20261222.md
 * (flap official quote-tokens API 2026-12-22 + BSC mainnet Portal
 * getQuoteTokenConfiguration checked one by one). 59 assets are enabled
 * on-chain (12 crypto + 47 RWA). oOPENAI is in flap's API list but
 * enabled=0 on-chain, so it is deliberately NOT listed here.
 *
 * Graduation target (atomic first-buy quoteAmt that fills the curve):
 *   target = r * 2.6385329346
 * r moves with the asset price and flap adjusts it, so the number shown
 * is computed live from the r snapshot below and is a placeholder until
 * re-read from flap's API right before launch — never hard-code a
 * target from this file into a contract call.
 *
 * Production copy (2026-12-23): same verified list as the dev mock;
 * depth status is data, not UI decoration — see flapPresale.ts gating.
 *
 * Privacy-path availability: subscribing to a non-BNB pair with shielded
 * BNB needs a liquid Pancake V2 WBNB direct pair for the in-transaction
 * BNB -> quote conversion. That depth has NOT been checked per asset
 * yet, so every non-BNB asset is `privacyPath: 'depth-unchecked'`
 * （待核查） — the UI must not present them as all working. The public
 * path (subscribePublic, not private) does not need that pair.
 *
 * 7 RWA assets have nativeSwap = 0 (pPOLY, TENCENTB, MINIMAXB, ZHIPUB,
 * BRKBB, AGPUB, CYPHB): flap cannot internally swap BNB into them, so
 * post-launch buy/sell through the existing privacy channels is
 * unverified for pairs using them （发射后买卖待验）.
 */
export type PairCategory = 'crypto' | 'rwa';

/** 'bnb' = native, no conversion. 'depth-unchecked' = WBNB direct-pair
 *  depth not verified yet, privacy path may be unavailable. */
export type PrivacyPathStatus = 'bnb' | 'depth-unchecked';

export interface PairAsset {
  symbol: string;
  category: PairCategory;
  /** Quote-token contract on BSC mainnet (zero address = native BNB). */
  address: string;
  decimals: number;
  /** flap curve parameter r (snapshot 2026-12-22; moves with price). */
  r: number;
  /** Portal nativeToQuoteSwapType. 0 on a non-BNB asset = flap cannot
   *  swap BNB into it internally. */
  nativeSwap: number;
  /** Checked enabled=1 on the mainnet Portal (2026-12-22). */
  verified: boolean;
  privacyPath: PrivacyPathStatus;
  /** nativeSwap=0 non-BNB: post-launch trading via existing channels
   *  still needs separate verification. */
  postLaunchTradePending: boolean;
}

/** Graduation gross quoteAmt = r * this (calibrated 2026-12-22). */
export const GRADUATION_FACTOR = 2.6385329346;

interface PairSeed {
  symbol: string;
  category: PairCategory;
  address: string;
  decimals: number;
  r: number;
  nativeSwap: number;
}

const SEEDS: PairSeed[] = [
  { symbol: 'BNB', category: 'crypto', address: '0x0000000000000000000000000000000000000000', decimals: 18, r: 6.14, nativeSwap: 0 },
  { symbol: 'USDT', category: 'crypto', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18, r: 3837, nativeSwap: 3 },
  { symbol: 'USDC', category: 'crypto', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18, r: 3837, nativeSwap: 7 },
  { symbol: 'U', category: 'crypto', address: '0xcE24439F2D9C6a2289F741120FE202248B666666', decimals: 18, r: 3837, nativeSwap: 3 },
  { symbol: 'ZEC', category: 'crypto', address: '0x1Ba42e5193dfA8B03D15dd1B86a3113bbBEF8Eeb', decimals: 18, r: 6.14, nativeSwap: 7 },
  { symbol: 'NEAR', category: 'crypto', address: '0x1Fa4a73a3F0133f0025378af00236f3aBDEE5D63', decimals: 18, r: 1534.8, nativeSwap: 7 },
  { symbol: 'USD1', category: 'crypto', address: '0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d', decimals: 18, r: 3837, nativeSwap: 3 },
  { symbol: 'UUSD', category: 'crypto', address: '0x61a10E8556BEd032eA176330e7F17D6a12a10000', decimals: 18, r: 3837, nativeSwap: 7 },
  { symbol: 'MYX', category: 'crypto', address: '0xD82544bf0dfe8385eF8FA34D67e6e4940CC63e16', decimals: 18, r: 127900, nativeSwap: 7 },
  { symbol: 'BTCB', category: 'crypto', address: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', decimals: 18, r: 0.0799375, nativeSwap: 7 },
  { symbol: 'SOL', category: 'crypto', address: '0x570A5D26f7765Ecb712C0924E4De545B89fD43dF', decimals: 18, r: 63.95, nativeSwap: 7 },
  { symbol: 'ETH', category: 'crypto', address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', decimals: 18, r: 2.47548387, nativeSwap: 7 },
  { symbol: 'FQI', category: 'rwa', address: '0xf9973eb58045DA17066Bc8fC4807602852547777', decimals: 18, r: 3837, nativeSwap: 7 },
  { symbol: 'FMUSK', category: 'rwa', address: '0xFE1049935C793a8ba171EA5f2E2c5562Bed07777', decimals: 18, r: 3837, nativeSwap: 7 },
  { symbol: 'pPOLY', category: 'rwa', address: '0x1D80392D12CAAaF9E333Bb0bb7f021eaCf297Fe6', decimals: 18, r: 383.7, nativeSwap: 0 },
  { symbol: 'xKLSH', category: 'rwa', address: '0xE0cbb7FFc0883810569d84d78f02bbcB747cFe43', decimals: 18, r: 127.9, nativeSwap: 7 },
  { symbol: 'SPCXB', category: 'rwa', address: '0xbe9D156892E55e7154BcD3cB0FEA677F9D3103E1', decimals: 18, r: 28.422222222222222222, nativeSwap: 7 },
  { symbol: 'SKHYB', category: 'rwa', address: '0xCA750eF65f295BBECd685Abf54e82CAf297BDB61', decimals: 18, r: 28.422222222222222222, nativeSwap: 7 },
  { symbol: 'SPYB', category: 'rwa', address: '0x7138b48df7D98D7e3cc221BfE7192D0a178182D8', decimals: 18, r: 5.13783051, nativeSwap: 7 },
  { symbol: 'XAUT', category: 'rwa', address: '0x21cAef8A43163Eea865baeE23b9C2E327696A3bf', decimals: 6, r: 0.94232929, nativeSwap: 7 },
  { symbol: 'QQQB', category: 'rwa', address: '0x205812CdBed920aFf76C6580abD681a46D11efc7', decimals: 18, r: 5.68592593, nativeSwap: 7 },
  { symbol: 'NVDAB', category: 'rwa', address: '0x02Fca66C1D1aFB4E2A7884261eB00F63598a7436', decimals: 18, r: 30.696, nativeSwap: 7 },
  { symbol: 'AAPLB', category: 'rwa', address: '0x431a3BEE82E2ca41e49895CbECE5bB0F76A89b7A', decimals: 18, r: 11.63030303, nativeSwap: 7 },
  { symbol: 'TSLAB', category: 'rwa', address: '0x5b1910eAaD6450E50f816082Aa078C41F10C292f', decimals: 18, r: 9.5925, nativeSwap: 7 },
  { symbol: 'EWYB', category: 'rwa', address: '0xBE82F76637DBA2C114C41Df856c2C51e522E2Cb8', decimals: 18, r: 28.422222222222222222, nativeSwap: 7 },
  { symbol: 'TENCENTB', category: 'rwa', address: '0x05296f8EdE17A56fF900213B5A973f280f94a599', decimals: 18, r: 85.26666667, nativeSwap: 0 },
  { symbol: 'MINIMAXB', category: 'rwa', address: '0xE5f1aC04227347Fb57542E627C117c1E61b787Ea', decimals: 18, r: 255.8, nativeSwap: 0 },
  { symbol: 'ZHIPUB', category: 'rwa', address: '0xf4cB91B103F688Bac64A97C9EB78253Ac20B93A9', decimals: 18, r: 85.26666667, nativeSwap: 0 },
  { symbol: 'ANTB', category: 'rwa', address: '0x38Dd26788Cf2d901E3aBf04efE3007d459d0Fc53', decimals: 18, r: 28.422222222222222222, nativeSwap: 7 },
  { symbol: 'BRKBB', category: 'rwa', address: '0xD42890342929F9Ee362a8dE900B638BC10095346', decimals: 18, r: 6.395, nativeSwap: 0 },
  { symbol: 'wBANKCx', category: 'rwa', address: '0xdd5126d49B4C1e075C5b4249e289F1A00Cc0A285', decimals: 18, r: 4796.25, nativeSwap: 7 },
  { symbol: 'wXIAOx', category: 'rwa', address: '0x076CF393E701839FC7a5832D2c68AaFA235682AE', decimals: 18, r: 1279, nativeSwap: 7 },
  { symbol: 'wTCENTx', category: 'rwa', address: '0x41333Df9E7639188BBfca5522dC4844398Af9f9E', decimals: 18, r: 76.74, nativeSwap: 7 },
  { symbol: 'wPOPMTx', category: 'rwa', address: '0x4Ebf5Fd25B02022AfaD96E2fA25dA54A246FDEd0', decimals: 18, r: 201.947368421052631578, nativeSwap: 7 },
  { symbol: 'AGPUB', category: 'rwa', address: '0xa455ae0f04a2b86eee47adCA98985E61D14CbEfb', decimals: 18, r: 639.5, nativeSwap: 0 },
  { symbol: 'CYPHB', category: 'rwa', address: '0x0393c28065C54E48b45BDB05eFf5C401cF891DA1', decimals: 18, r: 3837, nativeSwap: 0 },
  { symbol: 'AMCB', category: 'rwa', address: '0x96e7d606e229448eF817A7f35fd7394C3E15d00C', decimals: 18, r: 959.25, nativeSwap: 7 },
  { symbol: 'aWDH', category: 'rwa', address: '0x6458D4844ccaaD06dbf566D1df93D8815f89D9b0', decimals: 18, r: 3837, nativeSwap: 7 },
  { symbol: 'MSFTB', category: 'rwa', address: '0x80106cb3EAD06659A5ad19DF39D9b4733863B9b0', decimals: 18, r: 9.028235294117647058, nativeSwap: 7 },
  { symbol: 'GOOGLB', category: 'rwa', address: '0x3F53De71c126BdaBAe20f9cD64848d317f6C3238', decimals: 18, r: 13.952727272727272727, nativeSwap: 7 },
  { symbol: 'HOODB', category: 'rwa', address: '0xA394dCEa3fd3847fD793afBFd163E2e3858B7c65', decimals: 18, r: 54.814285714285714285, nativeSwap: 7 },
  { symbol: 'BABAB', category: 'rwa', address: '0x4eF9d3062c7F6ebA4AAE4990c5036598C6eff4ec', decimals: 18, r: 42.633333333333333333, nativeSwap: 7 },
  { symbol: 'GMEB', category: 'rwa', address: '0x46cEeFDa28Dd7207059ed19B0acdc026955bb15C', decimals: 18, r: 159.875, nativeSwap: 7 },
  { symbol: 'NFLXB', category: 'rwa', address: '0xD6829Ea836b6FA224d099D40E54B31262f874631', decimals: 18, r: 63.95, nativeSwap: 7 },
  { symbol: 'MSTRB', category: 'rwa', address: '0xE87afb3076AeB0f9B14E368DE8145ae6a2826A14', decimals: 18, r: 63.95, nativeSwap: 7 },
  { symbol: 'DJTB', category: 'rwa', address: '0xF2ec508422174Ee564de98187db9359D318AFB6b', decimals: 18, r: 1279, nativeSwap: 7 },
  { symbol: 'SOXSB', category: 'rwa', address: '0xE28Cd11C99AF2df76bb8aDA4Cd0ef3904378280F', decimals: 18, r: 95.925, nativeSwap: 7 },
  { symbol: 'SOXLB', category: 'rwa', address: '0xd97d097a89113fa59b76c572E5b2Eb647E8eefaf', decimals: 18, r: 85.26666667, nativeSwap: 7 },
  { symbol: 'MRNAB', category: 'rwa', address: '0x5fd86da9B05abE396fe9d02a4A213A7c00556503', decimals: 18, r: 15.348, nativeSwap: 7 },
  { symbol: 'FLNCB', category: 'rwa', address: '0x4af1D41cd9dD950dcA43984b43aaA2A8702714Ac', decimals: 18, r: 639.5, nativeSwap: 7 },
  { symbol: 'SQQQB', category: 'rwa', address: '0x25e572B466D152604D9E6C3e53B432B978825342', decimals: 18, r: 95.925, nativeSwap: 7 },
  { symbol: 'BNCB', category: 'rwa', address: '0x4902C5ebc598265Ed2212b559B042De8a5Eeec3f', decimals: 18, r: 1534.8, nativeSwap: 7 },
  { symbol: 'FXIon', category: 'rwa', address: '0x9b8E987e6fEc8Cf1380C4dcA7071e2C7853AEEA1', decimals: 18, r: 109.628571428571428571, nativeSwap: 7 },
  { symbol: 'BMNRB', category: 'rwa', address: '0x3548Da95a9eFFE481e8604664d75e95821e557F5', decimals: 18, r: 319.75, nativeSwap: 7 },
  { symbol: 'BILIon', category: 'rwa', address: '0x91fc7371d6dE682A1e8CFcB4EB7dA693312A03a4', decimals: 18, r: 348.818181818181818181, nativeSwap: 7 },
  { symbol: 'SGOVon', category: 'rwa', address: '0xc008c5F579ec1450F20099c39F587547e27c7523', decimals: 18, r: 34.26749453, nativeSwap: 7 },
  { symbol: 'TLTon', category: 'rwa', address: '0xf69e40069aC227C11459E3f4e8a446b3401616b6', decimals: 18, r: 42.633333333333333333, nativeSwap: 7 },
  { symbol: 'EWJB', category: 'rwa', address: '0x26E32dAb9F844d7256Db4195b3a43750272A51E9', decimals: 18, r: 42.633333333333333333, nativeSwap: 7 },
  { symbol: 'EWTB', category: 'rwa', address: '0x24824404bB9577697D11A07a5d88341191dE6578', decimals: 18, r: 42.633333333333333333, nativeSwap: 7 },
];

export const PAIR_ASSETS: PairAsset[] = SEEDS.map((s) => ({
  ...s,
  verified: true,
  privacyPath: s.symbol === 'BNB' ? 'bnb' : 'depth-unchecked',
  postLaunchTradePending: s.symbol !== 'BNB' && s.nativeSwap === 0,
}));

export const pairAssetBySymbol = (symbol: string): PairAsset =>
  PAIR_ASSETS.find((a) => a.symbol === symbol) ?? PAIR_ASSETS[0];

/** Placeholder graduation target in whole quote-asset units, computed
 *  live from the r snapshot. Re-read r from flap before any real use. */
export const graduationTarget = (a: PairAsset): number => a.r * GRADUATION_FACTOR;

/** Display formatting that keeps small targets (BTCB 0.21, XAUT 2.49)
 *  readable without scientific notation. */
export const fmtPairAmount = (v: number): string => {
  if (!Number.isFinite(v)) return '—';
  const digits = v >= 1000 ? 2 : v >= 10 ? 4 : 6;
  return v.toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: digits,
  });
};

/** Live graduation target: re-read flap's CURRENT curve parameter r
 *  for this asset from flap's official quote-tokens API at creation
 *  time. The r snapshot above (2026-12-22) is display-only and must
 *  never be locked into a contract — r moves with price. Throws on
 *  any failure (network, asset missing, bad r); callers must abort
 *  creation rather than fall back to the snapshot. */
export async function fetchLiveGraduationTarget(
  asset: PairAsset
): Promise<{ r: number; target: number }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  let data: unknown;
  try {
    const res = await fetch('https://flap.sh/api/launch/quote-tokens', {
      signal: ctrl.signal,
      headers: { accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`flap live parameters HTTP ${res.status}`);
    data = await res.json();
  } catch (e) {
    throw new Error(
      `flap live parameters unavailable (${(e as Error).message || 'network'}) — creation aborted, snapshot not used`
    );
  } finally {
    clearTimeout(timer);
  }
  const chains = (data as { chains?: Array<Record<string, unknown>> })?.chains;
  const chain = Array.isArray(chains)
    ? chains.find((c) => Number(c.chainId) === 56)
    : undefined;
  const tokens = chain?.quoteTokens as
    | Array<{ address?: string; decimals?: number; curve?: { r?: string } }>
    | undefined;
  const hit = Array.isArray(tokens)
    ? tokens.find(
        (tk) =>
          typeof tk.address === 'string' &&
          tk.address.toLowerCase() === asset.address.toLowerCase()
      )
    : undefined;
  if (!hit) throw new Error('flap live parameters: asset not in current flap list — creation aborted');
  if (hit.decimals != null && Number(hit.decimals) !== asset.decimals)
    throw new Error('flap live parameters: decimals mismatch — creation aborted');
  const r = Number(hit.curve?.r);
  if (!Number.isFinite(r) || r <= 0)
    throw new Error('flap live parameters: invalid r — creation aborted');
  return { r, target: r * GRADUATION_FACTOR };
}
