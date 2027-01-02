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
  | 'unknown' // broadcast may have happened; outcome unknown, do not resubmit
  | 'mined-reverted' // tx landed and reverted; principal stayed, gas was paid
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
    network: '网络连不上链（节点没响应或太忙），这一步还没广播、钱没动。等几秒再重试，或换个网络。',
    estimate:
      '钱包估算手续费时失败了，交易没有发出去，钱没动。再点一次重试；还不行就刷新页面或换个钱包网络节点。',
    reverted: '这笔按现在的状态上链会被合约拒绝，钱没动。刷新页面确认金额和余额后再试。',
    quote: '跨链报价没拿到（报价服务忙或限流），钱没动。等几秒重新报价。',
    relayer:
      '中继服务器没能帮你提交这笔，钱没动。可以等几秒重试；也可以勾选「改用自己的钱包提交」，但那样你的钱包地址会和这次提现关联起来，隐私变差。',
    unknown:
      '这笔可能已经广播出去了，结果未知——不要重复提交。先刷新页面看余额变化，或到区块浏览器查这笔交易，确认没上链再重试。',
    'mined-reverted':
      '这笔已经上链但被合约拒绝（revert）：本金没动，只付了链上手续费（gas）。刷新确认金额和余额后再试。',
    generic: '没成功。先刷新页面确认余额和链上状态，确认这笔没上链再重试，不要重复提交同一笔。',
  },
  en: {
    rejected: 'You cancelled in the wallet — nothing was sent and no money moved. Tap again to continue.',
    insufficient:
      'Wallet balance is too low: on top of the deposit amount you need a little BNB left for the chain fee (gas). Lower the amount or top up the wallet first.',
    network: 'Could not reach the chain (node not responding or busy). Nothing was broadcast at this step and no money moved — wait a few seconds and retry.',
    estimate:
      'The wallet failed while estimating the chain fee; the transaction was not sent and no money moved. Try again, or refresh the page.',
    reverted: 'The contract would reject this call as-is. No money moved — refresh and check the amount and balance.',
    quote: 'Could not get a cross-chain quote (quote service busy or rate-limited). No money moved — re-quote in a few seconds.',
    relayer:
      'The relayer could not submit this for you; no money moved. Retry in a few seconds, or tick "submit with my own wallet" — that links your wallet to this withdrawal and weakens privacy.',
    unknown:
      'This may already have been broadcast — the outcome is unknown. Do not submit it again. Refresh to check your balance, or look the transaction up on the explorer, and only retry once you confirm it never landed.',
    'mined-reverted':
      'This landed on-chain and was rejected (reverted): the principal did not move, only the chain fee (gas) was paid. Refresh and check the amount and balance before retrying.',
    generic: 'It did not go through. Refresh and check your balance and on-chain state first; only retry once you confirm it never landed — do not submit the same operation twice.',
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
  const duck = err as { definite?: unknown; txHash?: unknown; code?: unknown } | null;
  // Broadcast-ambiguous first: a tx hash in hand, a relay error marked
  // not-definite, or wording that only occurs after submission means
  // the outcome is unknown — never tell the user "no money moved".
  if (
    duck?.definite === false ||
    text.includes('already_submitted') ||
    text.includes('submit_ambiguous') ||
    text.includes('tx_unknown') ||
    text.includes('already submitted') ||
    text.includes('may have landed') ||
    text.includes('may already') ||
    text.includes('broadcast happened') ||
    text.includes('receipt not found') ||
    text.includes('not confirmed in time') ||
    text.includes('event missing') ||
    ((text.includes('timeout') || text.includes('timed out')) &&
      (typeof duck?.txHash === 'string' || text.includes('submit') || text.includes('broadcast') || text.includes('relayer')))
  )
    return 'unknown';
  if (
    text.includes('reverted on-chain') ||
    text.includes('transaction reverted') ||
    text.includes('tx_reverted')
  )
    return 'mined-reverted';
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

/** Known adapter messages (thrown in one language) mapped to the other,
 *  so a Chinese UI never shows a raw English error and vice versa.
 *  Matched by substring, longest/most specific first. */
const KNOWN: Array<{ match: string; zh: string; en: string }> = [
  { match: 'note has no tree index', zh: '票据还没同步到链上树，先点同步再试。钱没动。', en: 'Note has no tree index yet — sync first. No money moved.' },
  { match: 'Note leaf index unknown', zh: '票据下标还没同步，等几秒同步后再试。钱没动。', en: 'Note leaf index unknown — wait for sync and retry. No money moved.' },
  { match: 'leaf scan gap', zh: '链上数据同步中（票据列表有缺口），等几秒重试。钱没动。', en: 'Chain data is still syncing (leaf gap) — retry in a few seconds. No money moved.' },
  { match: 'Leaf list incomplete', zh: '票据列表还没同步完整，等几秒重试。钱没动。', en: 'Leaf list incomplete — retry in a few seconds. No money moved.' },
  { match: 'Local Merkle root does not match', zh: '本地票据树与链上对不上，先同步再重试。钱没动。', en: 'Local note tree does not match chain — sync and retry. No money moved.' },
  { match: 'Deposits are paused', zh: '存款暂时暂停。你的钱没被锁，交易和提现照常可用。', en: 'Deposits are temporarily paused. Your money is not locked — trading and withdrawing still work.' },
  { match: 'per-deposit cap', zh: '超过单笔存款上限，减小金额再试。钱没动。', en: 'Amount exceeds the per-deposit cap — lower it and retry. No money moved.' },
  { match: 'Amount must be greater than 0', zh: '金额必须大于 0。', en: 'Amount must be greater than 0.' },
  { match: 'Invalid amount', zh: '金额不对，检查后重试。钱没动。', en: 'Invalid amount — check and retry. No money moved.' },
  { match: 'Quote too small', zh: '报价太小（滑点后到账为零），加大金额或调高滑点。钱没动。', en: 'Quote too small (min-out rounds to zero) — raise the amount or slippage. No money moved.' },
  { match: 'No route for this token', zh: '这个代币在已开通通道上没有路由（没找到交易对），买不了。钱没动。', en: 'No route for this token on the enabled channels (no pair found). No money moved.' },
  { match: 'No Uniswap V3 route', zh: '这个代币在 X Layer 没有可用路由，买不了。钱没动。', en: 'No route for this token on X Layer. No money moved.' },
  { match: 'No trading channel is enabled', zh: '当前没有开通的交易通道，稍后再试。钱没动。', en: 'No trading channel is enabled right now. No money moved.' },
  { match: 'channel is not enabled', zh: '这个交易通道还没开通。钱没动。', en: 'That trading channel is not enabled yet. No money moved.' },
  { match: 'blocked for new buys', zh: '该代币已被协议暂停新买入。钱没动。', en: 'This token is blocked for new buys by the protocol. No money moved.' },
  { match: 'Insufficient vault balance', zh: '金库余额不足，减小金额再试。钱没动。', en: 'Insufficient vault balance — lower the amount. No money moved.' },
  { match: 'Invalid key backup', zh: '钥匙备份无效，检查是否复制完整。旧钥匙没有被覆盖。', en: 'Invalid key backup — check it was copied in full. Your old key was not overwritten.' },
  { match: 'Invalid ML-DSA-65 public key', zh: '这不是有效的 ML-DSA-65 公钥。旧钥匙没有被覆盖。', en: 'Not a valid ML-DSA-65 public key. Your old key was not overwritten.' },
  { match: 'Backup password must be at least 8', zh: '备份口令至少 8 位。', en: 'Backup password must be at least 8 characters.' },
  { match: 'Not an encrypted UNNAMED backup', zh: '这不是加密的 UNNAMED 备份文件（明文备份不接受）。', en: 'Not an encrypted UNNAMED backup (plaintext backups are refused).' },
  { match: 'Backup file is not valid JSON', zh: '备份文件不是有效的 JSON，换个文件再试。', en: 'Backup file is not valid JSON — try another file.' },
  { match: 'Note vault is locked', zh: '票据保险箱还锁着，先解锁再操作。钱没动。', en: 'Note vault is locked — unlock it first. No money moved.' },
  { match: 'No encrypted note vault', zh: '这个浏览器还没有票据保险箱，先设置票据锁。', en: 'No note vault in this browser yet — set up the note lock first.' },
  { match: 'Passkey is not available', zh: '当前浏览器/环境不支持 Passkey，改用口令锁。', en: 'Passkey is not available in this browser/environment — use the password lock.' },
  { match: 'relayer rejected', zh: '中继拒绝了这笔提交，钱没动。等几秒重试，或检查金额/滑点。', en: 'The relayer rejected this submission; no money moved. Retry in a few seconds, or check amount/slippage.' },
  { match: '隐私余额不足', zh: '隐私余额不足，减小金额或先存款。钱没动。', en: 'Insufficient shielded balance — lower the amount or deposit first. No money moved.' },
  { match: '票据太碎', zh: '票据太碎了（拆在太多小票据里），先提现再重新存入合并，或减小金额。钱没动。', en: 'Notes are too fragmented — withdraw and re-deposit to merge, or lower the amount. No money moved.' },
  { match: '收款地址不是有效的', zh: '收款地址不是有效的 0x 地址，检查后重试。钱没动。', en: 'Recipient is not a valid 0x address — check and retry. No money moved.' },
  { match: '金额必须大于 0', zh: '金额必须大于 0。', en: 'Amount must be greater than 0.' },
  { match: '报价为零', zh: '报价为零，金额太小。钱没动。', en: 'Quote is zero — amount too small. No money moved.' },
  { match: '凭证码无效', zh: '凭证码无效，检查是否复制完整。', en: 'Invalid credential code — check it was copied in full.' },
  { match: '已经导入过了', zh: '这张凭证已经导入过了。', en: 'This credential is already imported.' },
  { match: '先同步再试', zh: '还没同步上链，先同步再试。钱没动。', en: 'Not synced on-chain yet — sync and retry. No money moved.' },
  { match: 'Decryption failed', zh: '解密失败：口令不对，或备份文件损坏。', en: 'Decryption failed — wrong password or corrupted backup file.' },
  { match: 'unexpected shape', zh: '备份内容格式不对，换个备份文件再试。', en: 'Backup contents have an unexpected shape — try another backup file.' },
  { match: 'Note vault already exists', zh: '票据保险箱已经存在，直接解锁即可。', en: 'Note vault already exists — unlock it instead.' },
  { match: 'Unlock the note vault first', zh: '先解锁票据保险箱再操作。钱没动。', en: 'Unlock the note vault first. No money moved.' },
  { match: 'Enter an amount above zero', zh: '金额要大于 0。', en: 'Enter an amount above zero.' },
  { match: 'flap live parameters', zh: '读不到 flap 现行参数，创建已中止（没有用旧快照）。钱没动，稍后再试。', en: 'Could not read current flap parameters — creation aborted (old snapshot not used). No money moved; retry later.' },
  { match: '余额不足', zh: '余额不足，减小金额再试。钱没动。', en: 'Insufficient balance — lower the amount. No money moved.' },
];

function knownMessage(err: unknown, locale: 'zh' | 'en'): string | null {
  const msg = String((err as Error)?.message ?? err ?? '');
  if (!msg || msg.length > 400) return null;
  // Wallet chain mismatch carries the chain numbers; rebuild bilingually.
  const chain = msg.match(/Wallet is on chain (\d+).*?\((\d+)\)/);
  if (chain)
    return locale === 'zh'
      ? `钱包在链 ${chain[1]}，先把钱包切到链 ${chain[2]} 再试。钱没动。`
      : `Wallet is on chain ${chain[1]}; switch it to chain ${chain[2]} first. No money moved.`;
  for (const k of KNOWN) if (msg.includes(k.match)) return k[locale];
  // Already-plain short message in the UI language (adapters throw some
  // of these directly): show as-is instead of a generic fallback. Raw
  // ethers dumps never qualify (long / hex / CALL_EXCEPTION markers).
  const hasCjk = /[\u4e00-\u9fff]/.test(msg);
  const rawDump = /CALL_EXCEPTION|0x[0-9a-fA-F]{40,}|missing revert|estimateGas/i.test(msg);
  if (!rawDump && msg.length <= 160 && ((locale === 'zh' && hasCjk) || (locale === 'en' && !hasCjk && /^[A-Z]/.test(msg) && !msg.includes('Error:'))))
    return msg;
  return null;
}

/** Translate a relayer detail string for Chinese UI (best effort). */
function localizeDetail(detail: string, locale: 'zh' | 'en'): string {
  if (locale === 'en') return detail;
  const map: Array<[RegExp, string]> = [
    [/insufficient/gi, '余额不足'],
    [/slippage/gi, '滑点超限'],
    [/stale (root|proof)/gi, '证明已过期'],
    [/nullifier/gi, '票据已花过'],
    [/expired/gi, '已过期'],
    [/not live|unavailable/gi, '未上线/不可用'],
    [/timeout|timed out/gi, '超时'],
    [/reverted|revert/gi, '被合约拒绝'],
  ];
  let out = detail;
  for (const [re, zh] of map) out = out.replace(re, zh);
  return out;
}

export function plainErrorMessage(
  err: unknown,
  locale: 'zh' | 'en',
  context?: 'quote'
): string {
  // Raw detail stays in the console for debugging, never in the toast.
  console.error('[unnamed] raw error:', err);
  const txHash = (err as { txHash?: unknown } | null)?.txHash;
  const hashNote =
    typeof txHash === 'string' && txHash
      ? locale === 'zh'
        ? ` 交易哈希：${txHash}`
        : ` Tx hash: ${txHash}`
      : '';
  if (err instanceof PlainError) {
    const base = MESSAGES[locale][err.kind];
    return (
      (err.detail
        ? `${base}（${locale === 'zh' ? '中继返回' : 'relayer said'}：${localizeDetail(err.detail, locale)}）`
        : base) + hashNote
    );
  }
  const kind = classifyError(err);
  // Ambiguous/mined outcomes outrank any known-message shortcut.
  if (kind === 'unknown' || kind === 'mined-reverted')
    return MESSAGES[locale][kind] + hashNote;
  const known = knownMessage(err, locale);
  if (known) return known;
  if (context === 'quote' && (kind === 'generic' || kind === 'network'))
    return MESSAGES[locale].quote;
  return MESSAGES[locale][kind] + hashNote;
}
