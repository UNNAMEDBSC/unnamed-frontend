/**
 * Plain-language wallet/chain errors.
 *
 * Raw ethers/wallet errors ("missing revert data", CALL_EXCEPTION,
 * estimateGas dumps with calldata) must never reach the toast: users
 * cannot act on them and they look like the contract rejected the
 * deposit. Classify into the few causes a user can actually fix,
 * log the raw error to console for debugging, and show one sentence.
 */
export type PlainErrorKind =
  | 'rejected' // user cancelled in the wallet
  | 'insufficient' // balance cannot cover amount + gas
  | 'network' // RPC / connection / timeout / rate limit
  | 'estimate' // wallet/RPC gas estimation failed before broadcast
  | 'reverted' // contract would reject this call (preflight eth_call)
  | 'quote' // cross-chain quote service problem
  | 'relayer' // relayer could not submit; detail carries its reason
  | 'generic';

export class PlainError extends Error {
  kind: PlainErrorKind;
  detail?: string;
  constructor(kind: PlainErrorKind, message: string, detail?: string) {
    super(message);
    this.kind = kind;
    this.detail = detail;
  }
}

const MESSAGES: Record<'zh' | 'en', Record<PlainErrorKind, string>> = {
  zh: {
    rejected: '你在钱包里取消了，没有发出去，钱没动。想继续就再点一次。',
    insufficient:
      '钱包余额不够：存款金额之外还要留一点 BNB 付链上手续费（gas）。减小金额或先往钱包转一点 BNB。',
    network: '网络连不上链（节点没响应或太忙），钱没动。等几秒再重试，或换个网络。',
    estimate:
      '钱包估算手续费时失败了，交易没有发出去，钱没动。再点一次重试；还不行就刷新页面或换个钱包网络节点。',
    reverted: '这笔按现在的状态上链会被合约拒绝，钱没动。刷新页面确认金额和余额后再试。',
    quote: '跨链报价没拿到（报价服务忙或限流），钱没动。等几秒重新报价。',
    relayer:
      '中继服务器没能帮你提交这笔，钱没动。可以等几秒重试；也可以勾选「改用自己的钱包提交」，但那样你的钱包地址会和这次提现关联起来，隐私变差。',
    generic: '没成功，钱没有动。再试一次；一直失败就刷新页面。',
  },
  en: {
    rejected: 'You cancelled in the wallet — nothing was sent and no money moved. Tap again to continue.',
    insufficient:
      'Wallet balance is too low: on top of the deposit amount you need a little BNB left for the chain fee (gas). Lower the amount or top up the wallet first.',
    network: 'Could not reach the chain (node not responding or busy). No money moved — wait a few seconds and retry.',
    estimate:
      'The wallet failed while estimating the chain fee; the transaction was not sent and no money moved. Try again, or refresh the page.',
    reverted: 'The contract would reject this call as-is. No money moved — refresh and check the amount and balance.',
    quote: 'Could not get a cross-chain quote (quote service busy or rate-limited). No money moved — re-quote in a few seconds.',
    relayer:
      'The relayer could not submit this for you; no money moved. Retry in a few seconds, or tick "submit with my own wallet" — that links your wallet to this withdrawal and weakens privacy.',
    generic: 'It did not go through and no money moved. Try again, or refresh the page.',
  },
};

function errText(err: unknown): string {
  const e = err as {
    code?: unknown;
    message?: string;
    shortMessage?: string;
    reason?: string;
    info?: { error?: { code?: unknown; message?: string } };
  } | null;
  return [
    String(e?.code ?? ''),
    String(e?.info?.error?.code ?? ''),
    e?.shortMessage ?? '',
    e?.reason ?? '',
    e?.info?.error?.message ?? '',
    e?.message ?? String(err ?? ''),
  ]
    .join(' ')
    .toLowerCase();
}

export function classifyError(err: unknown): PlainErrorKind {
  if (err instanceof PlainError) return err.kind;
  const text = errText(err);
  // User cancellation first: ethers ACTION_REJECTED, EIP-1193 4001.
  if (
    text.includes('action_rejected') ||
    text.includes('user rejected') ||
    text.includes('user denied') ||
    text.includes('rejected the request') ||
    /\b4001\b/.test(text)
  )
    return 'rejected';
  if (
    text.includes('insufficient funds') ||
    text.includes('insufficient balance') ||
    text.includes('exceeds balance') ||
    text.includes('not enough')
  )
    return 'insufficient';
  // Estimate-stage failure (the 2026-12-21 deposit screenshot):
  // wallet/RPC could not estimate gas, tx never broadcast.
  if (
    text.includes('missing revert data') ||
    text.includes('estimategas') ||
    text.includes('estimate gas') ||
    text.includes('gas required exceeds') ||
    text.includes('call_exception')
  )
    return 'estimate';
  if (
    text.includes('network') ||
    text.includes('timeout') ||
    text.includes('timed out') ||
    text.includes('fetch failed') ||
    text.includes('failed to fetch') ||
    text.includes('rate limit') ||
    text.includes('429') ||
    text.includes('502') ||
    text.includes('503') ||
    text.includes('server error')
  )
    return 'network';
  if (text.includes('relayer unavailable') || text.includes('relayer http')) return 'relayer';
  if (text.includes('revert') || text.includes('execution reverted')) return 'reverted';
  return 'generic';
}

/** True when the failure happened before broadcast at gas estimation,
 *  so retrying once with a fixed gasLimit is safe (no tx was sent). */
export function isEstimateFailure(err: unknown): boolean {
  return classifyError(err) === 'estimate';
}

export function plainErrorMessage(
  err: unknown,
  locale: 'zh' | 'en',
  context?: 'quote'
): string {
  // Raw detail stays in the console for debugging, never in the toast.
  console.error('[unnamed] raw error:', err);
  if (err instanceof PlainError) {
    const base = MESSAGES[locale][err.kind];
    return err.detail ? `${base}（${locale === 'zh' ? '中继返回' : 'relayer said'}：${err.detail}）` : base;
  }
  const kind = classifyError(err);
  if (context === 'quote' && (kind === 'generic' || kind === 'network'))
    return MESSAGES[locale].quote;
  return MESSAGES[locale][kind];
}
