import React, { useCallback, useEffect, useState } from 'react';
import { formatEther, isAddress, parseEther } from 'ethers';
import type { Eip1193Provider } from '@/types/protocol';
import {
  DEFAULT_RELAYER_FEE_WEI,
  SHIELD_TRANSFER_ADDRESS,
  createReceiveAddress,
  getReceiveOwnerId,
  shieldTransferBalanceWei,
  shieldTransferDeposit,
  shieldTransferImportClaim,
  shieldTransferNoteCount,
  shieldTransferSend,
  shieldTransferWithdraw,
  syncShieldTransfer,
  transferProtocolFee,
  type ShieldTransferState,
} from '@/adapters/shieldTransfer';
import { plainErrorMessage } from '@/lib/plainError';

interface Props {
  locale: 'zh' | 'en';
  account: string | null;
  walletProvider: Eip1193Provider | null;
  vaultUnlocked: boolean;
  onConnect: () => void;
  onUnlockVault: () => void;
  pushToast: (kind: 'success' | 'error', title: string, body?: string) => void;
}

type Mode = 'deposit' | 'send' | 'receive' | 'withdraw';

/** Shielded transfer tab (ZEC-style, BSC only): separate V2 pool from
 *  the trading pool. Deposit/withdraw public and free (user pays gas);
 *  in-pool transfer hides sender/recipient, charges 0.1% protocol fee
 *  on the gross amount plus a separate relayer fee; relayer submits
 *  and pays gas, wallet self-submit is the fallback. */
export const ShieldTransferPanel: React.FC<Props> = (props) => {
  const zh = props.locale === 'zh';
  const L = (z: string, e: string) => (zh ? z : e);
  const [mode, setMode] = useState<Mode>('deposit');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [balanceWei, setBalanceWei] = useState<bigint>(0n);
  const [noteCount, setNoteCount] = useState(0);
  const [poolState, setPoolState] = useState<ShieldTransferState | null>(null);
  const [receiveId, setReceiveId] = useState<string | null>(null);
  const [depositAmount, setDepositAmount] = useState('0.01');
  const [sendTo, setSendTo] = useState('');
  const [sendAmount, setSendAmount] = useState('0.004');
  const [claimCode, setClaimCode] = useState('');
  const [importCode, setImportCode] = useState('');
  const [withdrawTo, setWithdrawTo] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('0.004');

  const refreshLocal = useCallback(() => {
    if (!props.vaultUnlocked) return;
    try {
      setBalanceWei(shieldTransferBalanceWei());
      setNoteCount(shieldTransferNoteCount());
      setReceiveId(getReceiveOwnerId());
    } catch { /* vault locked mid-read */ }
  }, [props.vaultUnlocked]);

  useEffect(() => { refreshLocal(); }, [refreshLocal]);

  const sync = useCallback(async () => {
    try {
      const s = await syncShieldTransfer();
      setPoolState(s);
      refreshLocal();
    } catch (err) {
      props.pushToast('error', L('同步失败', 'Sync failed'), plainErrorMessage(err, props.locale));
    }
  }, [props, refreshLocal, zh]);

  useEffect(() => { void sync(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const guard = (): boolean => {
    if (!props.account || !props.walletProvider) { props.onConnect(); return false; }
    if (!props.vaultUnlocked) { props.onUnlockVault(); return false; }
    return true;
  };

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setStatus('');
    try {
      await fn();
      refreshLocal();
      void sync();
    } catch (err) {
      props.pushToast('error', L('操作失败', 'Failed'), plainErrorMessage(err, props.locale));
    } finally {
      setBusy(false);
      setStatus('');
    }
  };

  // Send amount is the gross total: recipient receives gross minus the
  // 0.1% protocol fee; the relayer fee is deducted on top of gross.
  const sendPreview = (() => {
    try {
      const gross = parseEther(sendAmount.trim() || '0');
      if (gross <= 0n) return null;
      const protocolFee = transferProtocolFee(gross);
      return { gross, protocolFee, received: gross - protocolFee };
    } catch {
      return null;
    }
  })();

  const parseAmt = (v: string): bigint => {
    const wei = parseEther(v.trim());
    if (wei <= 0n) throw new Error(L('金额必须大于 0', 'Amount must be above 0'));
    return wei;
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      props.pushToast('success', L('已复制', 'Copied'));
    } catch {
      props.pushToast('error', L('复制失败，手动选中复制', 'Copy failed — select and copy manually'));
    }
  };

  const inputCls =
    'w-full px-3.5 py-3 border border-line bg-surface text-base font-semibold tnum text-ink focus:outline-none focus:border-accent';
  const labelCls = 'block text-[12px] text-muted uppercase mb-1.5';
  const btnCls =
    'w-full py-3.5 px-3 min-h-[48px] text-xs font-semibold tracking-[0.040em] uppercase leading-snug disabled:opacity-40';
  const btnStyle = { backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' } as React.CSSProperties;

  return (
    <div className="max-w-xl space-y-5">
      <div className="border border-line bg-recessed p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase">
            {L('屏蔽转账——藏金额、藏收付款方', 'SHIELDED TRANSFER — AMOUNT & PARTIES HIDDEN')}
          </span>
          <span className="px-1.5 py-0.5 border border-accent text-accent text-[12px]">BSC</span>
        </div>
        <p className="text-xs text-muted leading-relaxed">
          {L(
            '这是独立的屏蔽转账池，和隐私交易池分开、票据不混。存入和提现免费（自己付 gas），地址、金额、时间公开；池内转账藏付款方和收款方，收 0.1% 协议费（转 1 BNB，收款人到账 0.999），另加 0.00015 BNB 中继费覆盖提交 gas，由中继提交付 gas。池子刚上线、票据还少，匿名集小，人多才真藏得住。未审计，票据丢了钱不可恢复。',
            'A separate shielded-transfer pool — not the trading pool; notes never mix. Deposits and withdrawals are free (you pay gas) and their address/amount/time are public; in-pool transfers hide sender and recipient, charge a 0.1% protocol fee (send 1 BNB, recipient receives 0.999), plus a separate 0.00015 BNB relayer fee covering submission gas — the relayer submits and pays gas. The pool is new with few notes, so the anonymity set is small. Unaudited; lost notes mean unrecoverable funds.'
          )}
        </p>
        <p className="text-[12px] text-muted break-all">
          {L('池合约', 'Pool')}: {SHIELD_TRANSFER_ADDRESS}
          {poolState && (
            <>
              {' · '}{L('池内票据', 'notes')} {poolState.nextIndex}
              {' · '}{L('已转账', 'transfers')} {poolState.totalTransfers}
              {' · '}{L('累计协议费', 'protocol fees')} {formatEther(poolState.totalProtocolFeesWei)} BNB
              {' · '}{L('累计中继费', 'relayer fees')} {formatEther(poolState.totalRelayerFeesWei)} BNB
              {poolState.depositsPaused ? ' · ' + L('存款已暂停', 'deposits paused') : ''}
            </>
          )}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-sm font-semibold tnum">
            {L('我的屏蔽余额', 'My shielded balance')}: {formatEther(balanceWei)} BNB
            <span className="text-muted text-[12px]"> ({noteCount} {L('张票', 'notes')})</span>
          </span>
          <button type="button" onClick={() => void sync()} className="underline text-[12px] uppercase">
            {L('同步', 'Sync')}
          </button>
        </div>
        {!props.vaultUnlocked && (
          <p className="text-[12px] text-accent font-semibold">
            {L('先解锁本地票据保险箱，才能看余额和操作。票据只存在这台设备，丢了钱就没了，记得导出加密备份。',
              'Unlock the local note vault first. Notes live only on this device — losing them loses the funds. Export an encrypted backup.')}
          </p>
        )}
      </div>

      <div className="grid grid-cols-4 border border-line text-[12px] font-semibold">
        {([
          ['deposit', L('存入', 'DEPOSIT')],
          ['send', L('屏蔽转账', 'SEND')],
          ['receive', L('收款', 'RECEIVE')],
          ['withdraw', L('提现', 'WITHDRAW')],
        ] as [Mode, string][]).map(([m, label]) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className="py-3 px-1 min-h-[48px] border-r last:border-r-0 border-line/40 break-words leading-snug"
            style={{
              backgroundColor: mode === m ? 'var(--bg-inverse)' : 'var(--bg-surface)',
              color: mode === m ? 'var(--text-inverse)' : 'var(--text-muted)',
            }}
          >
            {label}
          </button>
        ))}
      </div>

      {status && <p className="text-xs text-muted">{status}</p>}

      {mode === 'deposit' && (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!guard()) return;
            void run(async () => {
              const res = await shieldTransferDeposit({
                walletProvider: props.walletProvider!,
                account: props.account!,
                amountWei: parseAmt(depositAmount),
                onProgress: setStatus,
              });
              props.pushToast('success', L('已存入屏蔽转账池', 'Deposited into shielded transfer pool'), res.txHash.slice(0, 10) + '…');
            });
          }}
        >
          <div>
            <label className={labelCls}>{L('存入金额 (BNB)', 'AMOUNT (BNB)')}</label>
            <input type="number" step="0.001" min="0" value={depositAmount}
              onChange={(e) => setDepositAmount(e.target.value)} className={inputCls} />
            <p className="mt-1.5 text-[12px] text-muted leading-relaxed">
              {L('存入免费，自己付 gas。存款地址和金额公开。存大家常用的金额更不容易被单独认出来。留一点 BNB 付 gas。',
                'Deposits are free — you pay gas. Deposit address and amount are public. Common amounts blend in better. Keep a little BNB for gas.')}
            </p>
          </div>
          <button type="submit" disabled={busy} className={btnCls} style={btnStyle}>
            {!props.account ? L('先连接钱包', 'CONNECT WALLET FIRST')
              : busy ? L('等钱包确认…不要关页面', 'WAITING FOR WALLET… DO NOT CLOSE')
              : L('确认存入——钱包会弹窗', 'DEPOSIT — WALLET WILL ASK TO CONFIRM')}
          </button>
        </form>
      )}

      {mode === 'send' && (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!guard()) return;
            void run(async () => {
              const res = await shieldTransferSend({
                walletProvider: props.walletProvider!,
                recipientOwnerId: sendTo,
                grossAmountWei: parseAmt(sendAmount),
                onProgress: setStatus,
              });
              setClaimCode(res.claimCode);
              props.pushToast(
                'success',
                res.viaRelayer
                  ? L('屏蔽转账已上链（中继提交）', 'Shielded transfer on-chain (relayer-submitted)')
                  : L('屏蔽转账已上链（钱包自提交）', 'Shielded transfer on-chain (wallet self-submitted)'),
                L('收款人到账 ', 'Recipient receives ') + formatEther(res.outAmountWei) + ' BNB' +
                  (res.txHash ? ' · ' + res.txHash.slice(0, 10) + '…' : '')
              );
            });
          }}
        >
          <div>
            <label className={labelCls}>{L('收款方屏蔽地址（一串数字）', 'RECIPIENT SHIELDED ADDRESS (NUMBER)')}</label>
            <textarea value={sendTo} onChange={(e) => setSendTo(e.target.value)} rows={2}
              placeholder={L('让收款方在“收款”页生成后发给你', 'Ask the recipient to generate one on the Receive tab')}
              className={inputCls + ' text-sm break-all'} spellCheck={false} />
          </div>
          <div>
            <label className={labelCls}>
              {L('转账总额 (BNB，含 0.1% 协议费，不含中继费)', 'TOTAL TO SEND (BNB, incl. 0.1% protocol fee, excl. relayer fee)')}
            </label>
            <input type="number" step="0.001" min="0" value={sendAmount}
              onChange={(e) => setSendAmount(e.target.value)} className={inputCls} />
            {sendPreview && (
              <p className="mt-1.5 text-[12px] font-semibold tnum leading-relaxed">
                {L('预计到账', 'Recipient receives')} {formatEther(sendPreview.received)} BNB
                {' · '}{L('协议费 0.1%', 'protocol fee 0.1%')} {formatEther(sendPreview.protocolFee)} BNB
                {' · '}{L('中继费', 'relayer fee')} {formatEther(DEFAULT_RELAYER_FEE_WEI)} BNB
                {' · '}{L('票据共扣', 'total deducted')} {formatEther(sendPreview.gross + DEFAULT_RELAYER_FEE_WEI)} BNB
              </p>
            )}
            <p className="mt-1.5 text-[12px] text-muted leading-relaxed">
              {L('上面填的是转账总额，不是到账额：收款人到账 = 总额 − 0.1% 协议费（转 1 BNB 到账 0.999）。中继费 0.00015 BNB 与协议费分开，用来覆盖提交 gas，由中继提交并付 gas，你的钱包不会出现在转账旁；中继失败时回退钱包自提交，提交地址将公开、中继费归你自己。付款方和收款方藏在证明里；协议费金额链上公开，可反推转账总额的大致范围。单张票不够总额+中继费时先提现再存入合并。',
                'The amount above is the total, not what arrives: recipient receives total − 0.1% protocol fee (send 1 BNB, 0.999 arrives). The 0.00015 BNB relayer fee is separate from the protocol fee and covers submission gas — the relayer submits and pays gas, so your wallet never appears next to the transfer; if the relayer fails, your wallet self-submits instead, the submitter address becomes public and the relayer fee returns to you. Sender and recipient stay inside the proof; the protocol-fee amount is public on-chain and reveals the approximate total. If no single note covers total + relayer fee, withdraw and re-deposit to merge.')}
            </p>
          </div>
          <button type="submit" disabled={busy || !sendTo.trim()} className={btnCls} style={btnStyle}>
            {!props.account ? L('先连接钱包', 'CONNECT WALLET FIRST')
              : busy ? L('生成证明并发送…不要关页面', 'PROVING & SENDING… DO NOT CLOSE')
              : L('屏蔽转账', 'SEND SHIELDED')}
          </button>
          {claimCode && (
            <div className="border border-accent bg-recessed p-4 space-y-2">
              <div className="text-xs font-semibold text-accent">
                {L('把这个领取码私下发给收款方', 'SEND THIS CLAIM CODE TO THE RECIPIENT PRIVATELY')}
              </div>
              <p className="text-[12px] text-muted leading-relaxed">
                {L('收款方在“收款”页导入后才能花这笔钱，领取码里的金额是扣 0.1% 协议费后的实际到账额。领取码只对收款方的屏蔽地址有用，但也别公开贴。关页面前先复制保存。',
                  'The recipient imports it on the Receive tab to spend; the amount in the claim code is the actual received amount after the 0.1% protocol fee. It only works for their shielded address, but do not post it publicly. Copy it before closing this page.')}
              </p>
              <textarea readOnly value={claimCode} rows={3} className={inputCls + ' text-[12px] break-all'} />
              <button type="button" onClick={() => void copy(claimCode)}
                className="underline text-xs font-semibold uppercase">
                {L('复制领取码', 'COPY CLAIM CODE')}
              </button>
            </div>
          )}
        </form>
      )}

      {mode === 'receive' && (
        <div className="space-y-5">
          <div className="border border-line bg-surface p-4 space-y-2">
            <div className="text-[12px] text-muted uppercase">{L('我的屏蔽地址', 'MY SHIELDED ADDRESS')}</div>
            {receiveId ? (
              <>
                <p className="text-sm font-semibold break-all tnum">{receiveId}</p>
                <button type="button" onClick={() => void copy(receiveId)}
                  className="underline text-xs font-semibold uppercase">
                  {L('复制屏蔽地址', 'COPY SHIELDED ADDRESS')}
                </button>
                <p className="text-[12px] text-muted leading-relaxed">
                  {L('把这串数字发给付款方。收款密钥只存在本机保险箱里，换设备要靠加密备份恢复。重新生成后，旧地址收到的领取码将无法导入。',
                    'Share this number with the sender. The receiving secret lives only in this device vault; restore it on another device from your encrypted backup. Regenerating makes claim codes sent to the old address unimportable.')}
                </p>
              </>
            ) : (
              <p className="text-xs text-muted">
                {L('还没生成。生成后把屏蔽地址发给付款方，对方转账后会给你一个领取码。',
                  'Not generated yet. Generate one, share it with the sender, and import the claim code they send back.')}
              </p>
            )}
            <button
              type="button"
              disabled={busy}
              className="underline text-xs font-semibold uppercase disabled:opacity-40"
              onClick={() => {
                if (!guard()) return;
                if (receiveId && !window.confirm(L(
                  '重新生成会让旧屏蔽地址的领取码无法导入，确定吗？',
                  'Regenerating makes claim codes for the old address unimportable. Continue?'
                ))) return;
                void run(async () => {
                  const oid = await createReceiveAddress(props.account!);
                  setReceiveId(oid);
                  props.pushToast('success', L('屏蔽地址已生成', 'Shielded address generated'));
                });
              }}
            >
              {receiveId ? L('重新生成', 'REGENERATE') : L('生成我的屏蔽地址', 'GENERATE MY SHIELDED ADDRESS')}
            </button>
          </div>
          <form
            className="space-y-5"
            onSubmit={(e) => {
              e.preventDefault();
              if (!guard()) return;
              void run(async () => {
                const res = await shieldTransferImportClaim({
                  claimCode: importCode,
                  account: props.account!,
                });
                setImportCode('');
                props.pushToast('success', L('领取成功，已入屏蔽余额', 'Claimed into shielded balance'),
                  formatEther(res.amountWei) + ' BNB');
              });
            }}
          >
            <div>
              <label className={labelCls}>{L('导入领取码', 'IMPORT CLAIM CODE')}</label>
              <textarea value={importCode} onChange={(e) => setImportCode(e.target.value)} rows={3}
                placeholder={L('粘贴付款方私下发你的领取码', 'Paste the claim code the sender gave you privately')}
                className={inputCls + ' text-[12px] break-all'} spellCheck={false} />
            </div>
            <button type="submit" disabled={busy || !importCode.trim()} className={btnCls} style={btnStyle}>
              {busy ? L('校验中…', 'VERIFYING…') : L('导入领取', 'IMPORT & CLAIM')}
            </button>
          </form>
        </div>
      )}

      {mode === 'withdraw' && (
        <form
          className="space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (!guard()) return;
            const recip = (withdrawTo || props.account || '').trim();
            if (!isAddress(recip)) {
              props.pushToast('error', L('收款地址无效', 'Invalid recipient address'));
              return;
            }
            void run(async () => {
              const res = await shieldTransferWithdraw({
                walletProvider: props.walletProvider!,
                recipient: recip,
                amountWei: parseAmt(withdrawAmount),
                onProgress: setStatus,
              });
              props.pushToast('success', L('已提现', 'Withdrawn'), res.txHash.slice(0, 10) + '…');
            });
          }}
        >
          <div>
            <label className={labelCls}>{L('提现到地址（任意地址）', 'WITHDRAW TO (ANY ADDRESS)')}</label>
            <input type="text" value={withdrawTo} onChange={(e) => setWithdrawTo(e.target.value)}
              placeholder={props.account ?? '0x…'} className={inputCls + ' text-sm break-all'}
              spellCheck={false} autoComplete="off" />
            <p className="mt-1.5 text-[12px] text-muted leading-relaxed">
              {L('提现免费，自己付 gas。提现地址和金额公开。提到新地址更难和存款对上，但金额和时间仍可关联。',
                'Withdrawals are free — you pay gas. Withdrawal address and amount are public. A fresh address is harder to link to the deposit, but amount and time can still correlate.')}
            </p>
          </div>
          <div>
            <label className={labelCls}>{L('提现金额 (BNB)', 'AMOUNT (BNB)')}</label>
            <input type="number" step="0.001" min="0" value={withdrawAmount}
              onChange={(e) => setWithdrawAmount(e.target.value)} className={inputCls} />
          </div>
          <button type="submit" disabled={busy} className={btnCls} style={btnStyle}>
            {!props.account ? L('先连接钱包', 'CONNECT WALLET FIRST')
              : busy ? L('生成证明并发送…不要关页面', 'PROVING & SENDING… DO NOT CLOSE')
              : L('提现', 'WITHDRAW')}
          </button>
        </form>
      )}
    </div>
  );
};
