// Flap's full selectable asset list (59 enabled on flap, oOPENAI
// excluded as disabled on-chain), verified 2026-12-23 at block
// 141031799 against Pancake V2 pools: route 'bnb' =
// direct WBNB pool reserve >= 1 BNB, 'disabled' = no/shallow V2
// pool so the dividend swap cannot execute. Source data:
// unnamed-own-launchpad/flap-dividend-assets-20261223.json.
//
// Dividend v2 curve (channel 10) whitelists every route-'bnb' asset
// below (36 selectable incl. BNB/USDT); route-'disabled' entries
// stay disabled with the reason, never silently selectable.
export const DIVIDEND_CONTRACT_V2 = true;
export interface DividendAsset {
  symbol: string; address: string; decimals: number;
  category: string; route: 'bnb' | 'usdt' | 'disabled';
  wbnbReserveBnb: number | null;
}
export const DIVIDEND_ASSETS: DividendAsset[] = [
  { symbol: 'BNB', address: '0x0000000000000000000000000000000000000000', decimals: 18, category: 'crypto', route: 'bnb', wbnbReserveBnb: null },
  { symbol: 'USDT', address: '0x55d398326f99059fF775485246999027B3197955', decimals: 18, category: 'crypto', route: 'bnb', wbnbReserveBnb: 13613.535207691635 },
  { symbol: 'USDC', address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', decimals: 18, category: 'crypto', route: 'bnb', wbnbReserveBnb: 587.9459745831756 },
  { symbol: 'U', address: '0xcE24439F2D9C6a2289F741120FE202248B666666', decimals: 18, category: 'crypto', route: 'bnb', wbnbReserveBnb: 146.51001533870004 },
  { symbol: 'ZEC', address: '0x1Ba42e5193dfA8B03D15dd1B86a3113bbBEF8Eeb', decimals: 18, category: 'crypto', route: 'disabled', wbnbReserveBnb: 0.2735120188258442 },
  { symbol: 'NEAR', address: '0x1Fa4a73a3F0133f0025378af00236f3aBDEE5D63', decimals: 18, category: 'crypto', route: 'bnb', wbnbReserveBnb: 1.6765270200166238 },
  { symbol: 'USD1', address: '0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d', decimals: 18, category: 'crypto', route: 'bnb', wbnbReserveBnb: 161.9454567181664 },
  { symbol: 'UUSD', address: '0x61a10E8556BEd032eA176330e7F17D6a12a10000', decimals: 18, category: 'crypto', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'MYX', address: '0xD82544bf0dfe8385eF8FA34D67e6e4940CC63e16', decimals: 18, category: 'crypto', route: 'disabled', wbnbReserveBnb: 0.000979390053242935 },
  { symbol: 'BTCB', address: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', decimals: 18, category: 'crypto', route: 'bnb', wbnbReserveBnb: 2125.385065832993 },
  { symbol: 'SOL', address: '0x570A5D26f7765Ecb712C0924E4De545B89fD43dF', decimals: 18, category: 'crypto', route: 'bnb', wbnbReserveBnb: 8.538950129910585 },
  { symbol: 'ETH', address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', decimals: 18, category: 'crypto', route: 'bnb', wbnbReserveBnb: 2137.611552108167 },
  { symbol: 'FQI', address: '0xf9973eb58045DA17066Bc8fC4807602852547777', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'FMUSK', address: '0xFE1049935C793a8ba171EA5f2E2c5562Bed07777', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: 0.013572562313412336 },
  { symbol: 'pPOLY', address: '0x1D80392D12CAAaF9E333Bb0bb7f021eaCf297Fe6', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: 0.000374305245150561 },
  { symbol: 'xKLSH', address: '0xE0cbb7FFc0883810569d84d78f02bbcB747cFe43', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 8.158106777381965 },
  { symbol: 'SPCXB', address: '0xbe9D156892E55e7154BcD3cB0FEA677F9D3103E1', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 40.86429634974349 },
  { symbol: 'SKHYB', address: '0xCA750eF65f295BBECd685Abf54e82CAf297BDB61', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 12.190040171522853 },
  { symbol: 'SPYB', address: '0x7138b48df7D98D7e3cc221BfE7192D0a178182D8', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 8.512542556079554 },
  { symbol: 'XAUT', address: '0x21cAef8A43163Eea865baeE23b9C2E327696A3bf', decimals: 6, category: 'RWA', route: 'bnb', wbnbReserveBnb: 28.074309945078724 },
  { symbol: 'QQQB', address: '0x205812CdBed920aFf76C6580abD681a46D11efc7', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 70.65005922043648 },
  { symbol: 'NVDAB', address: '0x02Fca66C1D1aFB4E2A7884261eB00F63598a7436', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 14.764411514801495 },
  { symbol: 'AAPLB', address: '0x431a3BEE82E2ca41e49895CbECE5bB0F76A89b7A', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 15.607116553927641 },
  { symbol: 'TSLAB', address: '0x5b1910eAaD6450E50f816082Aa078C41F10C292f', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 47.96426387498872 },
  { symbol: 'EWYB', address: '0xBE82F76637DBA2C114C41Df856c2C51e522E2Cb8', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: 0.020113993724788864 },
  { symbol: 'TENCENTB', address: '0x05296f8EdE17A56fF900213B5A973f280f94a599', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'MINIMAXB', address: '0xE5f1aC04227347Fb57542E627C117c1E61b787Ea', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'ZHIPUB', address: '0xf4cB91B103F688Bac64A97C9EB78253Ac20B93A9', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'ANTB', address: '0x38Dd26788Cf2d901E3aBf04efE3007d459d0Fc53', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: 0.15771730368197237 },
  { symbol: 'BRKBB', address: '0xD42890342929F9Ee362a8dE900B638BC10095346', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: 0.000801260198821704 },
  { symbol: 'wBANKCx', address: '0xdd5126d49B4C1e075C5b4249e289F1A00Cc0A285', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: 0.04353898212822648 },
  { symbol: 'wXIAOx', address: '0x076CF393E701839FC7a5832D2c68AaFA235682AE', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'wTCENTx', address: '0x41333Df9E7639188BBfca5522dC4844398Af9f9E', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'wPOPMTx', address: '0x4Ebf5Fd25B02022AfaD96E2fA25dA54A246FDEd0', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'AGPUB', address: '0xa455ae0f04a2b86eee47adCA98985E61D14CbEfb', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'CYPHB', address: '0x0393c28065C54E48b45BDB05eFf5C401cF891DA1', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'AMCB', address: '0x96e7d606e229448eF817A7f35fd7394C3E15d00C', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'aWDH', address: '0x6458D4844ccaaD06dbf566D1df93D8815f89D9b0', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'MSFTB', address: '0x80106cb3EAD06659A5ad19DF39D9b4733863B9b0', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 8.369863071778415 },
  { symbol: 'GOOGLB', address: '0x3F53De71c126BdaBAe20f9cD64848d317f6C3238', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 9.888687620213357 },
  { symbol: 'HOODB', address: '0xA394dCEa3fd3847fD793afBFd163E2e3858B7c65', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 6.7855427631448 },
  { symbol: 'BABAB', address: '0x4eF9d3062c7F6ebA4AAE4990c5036598C6eff4ec', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 8.314356252023538 },
  { symbol: 'GMEB', address: '0x46cEeFDa28Dd7207059ed19B0acdc026955bb15C', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 18.580656474630445 },
  { symbol: 'NFLXB', address: '0xD6829Ea836b6FA224d099D40E54B31262f874631', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 7.9082773837634734 },
  { symbol: 'MSTRB', address: '0xE87afb3076AeB0f9B14E368DE8145ae6a2826A14', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 5.776670362087949 },
  { symbol: 'DJTB', address: '0xF2ec508422174Ee564de98187db9359D318AFB6b', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 4.689125167719233 },
  { symbol: 'SOXSB', address: '0xE28Cd11C99AF2df76bb8aDA4Cd0ef3904378280F', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 8.687382604095694 },
  { symbol: 'SOXLB', address: '0xd97d097a89113fa59b76c572E5b2Eb647E8eefaf', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 16.183542322741335 },
  { symbol: 'MRNAB', address: '0x5fd86da9B05abE396fe9d02a4A213A7c00556503', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 11.570575056996262 },
  { symbol: 'FLNCB', address: '0x4af1D41cd9dD950dcA43984b43aaA2A8702714Ac', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 6.766330260968102 },
  { symbol: 'SQQQB', address: '0x25e572B466D152604D9E6C3e53B432B978825342', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: 5.752475161051e-06 },
  { symbol: 'BNCB', address: '0x4902C5ebc598265Ed2212b559B042De8a5Eeec3f', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 24.295820394822286 },
  { symbol: 'FXIon', address: '0x9b8E987e6fEc8Cf1380C4dcA7071e2C7853AEEA1', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 26.195250687976763 },
  { symbol: 'BMNRB', address: '0x3548Da95a9eFFE481e8604664d75e95821e557F5', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 12.518415866727475 },
  { symbol: 'BILIon', address: '0x91fc7371d6dE682A1e8CFcB4EB7dA693312A03a4', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 8.680549154702158 },
  { symbol: 'SGOVon', address: '0xc008c5F579ec1450F20099c39F587547e27c7523', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 7.751225829721598 },
  { symbol: 'TLTon', address: '0xf69e40069aC227C11459E3f4e8a446b3401616b6', decimals: 18, category: 'RWA', route: 'bnb', wbnbReserveBnb: 7.622085836661083 },
  { symbol: 'EWJB', address: '0x26E32dAb9F844d7256Db4195b3a43750272A51E9', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
  { symbol: 'EWTB', address: '0x24824404bB9577697D11A07a5d88341191dE6578', decimals: 18, category: 'RWA', route: 'disabled', wbnbReserveBnb: null },
];
export const dividendAssetEnabled = (a: DividendAsset): boolean =>
  a.symbol === 'BNB' || a.symbol === 'USDT' || (DIVIDEND_CONTRACT_V2 && a.route !== 'disabled');
