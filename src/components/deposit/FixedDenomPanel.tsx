import React, { useCallback, useEffect, useState } from 'react';
import { formatEther, isAddress, parseEther } from 'ethers';
import type { Eip1193Provider } from '@/types/protocol';
import type { ShieldNote } from '@/lib/shield-notes';
import {
  DEFAULT_FIXED_RELAYER_FEE_WEI,
  FIXED_DENOMINATIONS,
  FIXED_DENOM_POOL_ADDRESS,
  MIN_FIXED_RELAYER_FEE_WEI,
  exportFixedDenomCredential,
  fixedDenomDeposit,
  fixedDenomNotes,
  fixedDenomWithdraw,
  fixedProtocolFee,
  importFixedDenomCredential,
  isFixedDenomConfigured,
  syncFixedDenom,
  type FixedDenomState,
} from '@/adapters/fixedDenom';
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

const denomLabel = (wei: bigint): string => formatEther(wei);

/** Fixed-denomination pool tab (Tornado-style, BSC only): deposit
 *  exactly 0.01 / 0.05 / 0.1 / 0.5 / 1 BNB, withdraw the whole
 *  credential to any
 *  address. Deposit/withdraw address, denomination and time are
 *  public; the deposit↔withdraw link hides in the same-denomination
 *  anonymity set. 0.1% protocol fee + separate relayer fee. */
export const FixedDenomPanel: React.FC<Props> = (props) => {
  const zh = props.locale === 'zh';
  const L = (z: string, e: string) => (zh ? z : e);
  const configured = isFixedDenomConfigured();
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [poolState, setPoolState] = useState<FixedDenomState | null>(null);
  const [notes, setNotes] = useState<ShieldNote[]>([]);
  const [denom, setDenom] = useState<bigint>(FIXED_DENOMINATIONS[0]);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [withdrawTo, setWithdrawTo] = useState('');
  const [relayerFee, setRelayerFee] = useState(formatEther(DEFAULT_FIXED_RELAYER_FEE_WEI));
  const [exportCode, setExportCode] = useState('');
  const [importCode, setImportCode] = useState('');

  const refreshLocal = useCallback(() => {
    if (!props.vaultUnlocked) return;
    try {
      setNotes(fixedDenomNotes());
    } catch { /* vault locked mid-read */ }
  }, [props.vaultUnlocked]);

  useEffect(() => { refreshLocal(); }, [refreshLocal]);

  const sync = useCallback(async () => {
    if (!configured) return;
    try {
      const s = await syncFixedDenom();
      setPoolState(s);
      refreshLocal();
    } catch (err) {
      props.pushToast('error', L('同步失败', 'Sync failed'), plainErrorMessage(err, props.locale));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configured, refreshLocal]);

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

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      props.pushToast('success', L('已复制', 'Copied'));
    } catch {
      props.pushToast('error', L('复制失败，手动选中复制', 'Copy failed — select and copy manually'));
    }
  };

  const unspent = notes.filter((n) => n.status === 'unspent');
  const selectedNote =
    unspent.find((n) => n.id === selectedNoteId) ?? unspent[0] ?? null;
  const relayerFeeWei = (() => {
    try { return parseEther(relayerFee.trim() || '0'); } catch { return null; }
  })();
  const withdrawPreview = selectedNote && relayerFeeWei != null
    ? (() => {
        const d = BigInt(selectedNote.amount);
        const protocolFee = fixedProtocolFee(d);
        return {
          denomination: d,
          protocolFee,
          relayerFee: relayerFeeWei,
          received: d - protocolFee - relayerFeeWei,
          feeTooLow: relayerFeeWei < MIN_FIXED_RELAYER_FEE_WEI,
        };
      })()
    : null;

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
            {L('固定面额池——存 0.01–1 五档，提到任意地址', 'FIXED POOL — DEPOSIT 0.01–1 (FIVE TIERS), WITHDRAW ANYWHERE')}
          </span>
          <span className="px-1.5 py-0.5 border border-accent text-accent text-[12px]">BSC</span>
        </div>
        <p className="text-xs text-muted leading-relaxed">
          {L(
            '龙卷风式固定面额池，和隐私交易池、屏蔽转账池分开，凭证不混。只能存固定五档（0.01 / 0.05 / 0.1 / 0.5 / 1 BNB），整张凭证一次提完、没有找零。存入和提现的地址、面额、时间都公开，藏的是「哪笔存款对应哪笔提现」——同面额存的人越多、等得越久，匿名集越大、越难对上；人少时隐私很弱。提现收 0.1% 协议费，另加中继费（默认 0.0002 BNB，最低 0.00012）覆盖提交 gas，由中继提交付 gas，你的钱包不会出现在提现旁；中继失败回退钱包自提交，提交地址将公开、中继费归你自己。单方测试 setup；凭证丢了钱不可恢复。',
            'A Tornado-style fixed-denomination pool — separate from the trading pool and the shielded-transfer pool; credentials never mix. Deposits are exactly 0.01 / 0.05 / 0.1 / 0.5 / 1 BNB and each credential withdraws whole, with no change. Deposit and withdrawal addresses, denominations and times are public; what is hidden is which deposit matches which withdrawal — the more same-denomination deposits and the longer you wait, the larger the anonymity set and the harder the link; with few deposits privacy is weak. Withdrawals charge a 0.1% protocol fee plus a separate relayer fee (default 0.0002 BNB, minimum 0.00012) covering submission gas — the relayer submits and pays gas, so your wallet never appears next to the withdrawal; if the relayer fails, your wallet self-submits, the submitter address becomes public and the relayer fee returns to you. Single-party test setup; a lost credential means unrecoverable funds.'
          )}
        </p>
        {configured ? (
          <p className="text-[12px] text-muted break-all">
            {L('池合约', 'Pool')}: {FIXED_DENOM_POOL_ADDRESS}
            {poolState && (
              <>
                {' · '}{L('总存款', 'deposits')} {poolState.totalDeposits}
                {' · '}{L('总提现', 'withdrawals')} {poolState.totalWithdrawals}
                {' · '}{L('池内余额', 'outstanding')} {formatEther(poolState.outstandingWei)} BNB
                {poolState.depositsPaused ? ' · ' + L('存款已暂停', 'deposits paused') : ''}
              </>
            )}
          </p>
        ) : (
          <p className="text-xs text-accent font-semibold leading-relaxed">
            {L('池合约还没填入这个版本，存入和提现暂时禁用（不会把钱发到占位地址）。',
              'The pool contract is not configured in this build yet — deposits and withdrawals are disabled (no funds can go to the placeholder address).')}
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-sm font-semibold tnum">
            {L('我的凭证', 'My credentials')}: {unspent.length} {L('张可用', 'unspent')}
            <span className="text-muted text-[12px]">
              {' '}({formatEther(unspent.reduce((a, n) => a + BigInt(n.amount), 0n))} BNB)
            </span>
          </span>
          <button type="button" onClick={() => void sync()} disabled={!configured}
            className="underline text-[12px] uppercase disabled:opacity-40">
            {L('同步', 'Sync')}
          </button>
        </div>
        {!props.vaultUnlocked && (
          <p className="text-[12px] text-accent font-semibold">
            {L('先解锁本地票据保险箱，才能看凭证和操作。凭证只存在这台设备，丢了钱就没了，记得导出备份码。',
              'Unlock the local note vault first. Credentials live only on this device — losing them loses the funds. Export a backup code.')}
          </p>
        )}
      </div>

      {status && <p className="text-xs text-muted">{status}</p>}

      {/* Deposit */}
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!guard()) return;
          void run(async () => {
            const res = await fixedDenomDeposit({
              walletProvider: props.walletProvider!,
              account: props.account!,
              denominationWei: denom,
              onProgress: setStatus,
            });
            props.pushToast('success', L('已存入固定面额池', 'Deposited into fixed pool'),
              `${denomLabel(denom)} BNB · ${res.txHash.slice(0, 10)}…`);
          });
        }}
      >
        <div>
          <div className={labelCls}>{L('选择面额 (BNB)', 'DENOMINATION (BNB)')}</div>
          <div className="grid grid-cols-2 sm:grid-cols-5 border border-line">
            {FIXED_DENOMINATIONS.map((d) => {
              const stats = poolState?.byDenomination[d.toString()];
              return (
                <button
                  key={d.toString()}
                  type="button"
                  onClick={() => setDenom(d)}
                  className="py-3 px-1 min-h-[56px] border-r last:border-r-0 border-line/40 text-sm font-semibold tnum leading-snug"
                  style={{
                    backgroundColor: denom === d ? 'var(--bg-inverse)' : 'var(--bg-surface)',
                    color: denom === d ? 'var(--text-inverse)' : 'var(--text-primary)',
                  }}
                >
                  {denomLabel(d)} BNB
                  <span className="block text-[12px] font-normal opacity-80">
                    {stats
                      ? L(
                          `匿名集 ${Math.max(stats.deposits - stats.withdrawals, 0)} 笔未提现存款`,
                          `anonymity set: ${Math.max(stats.deposits - stats.withdrawals, 0)} unwithdrawn deposits`
                        )
                      : L('匿名集 —', 'anonymity set: —')}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-1.5 text-[12px] text-muted leading-relaxed">
            {L('存入免费，自己付 gas，另留一点 BNB 付 gas。存款地址和面额公开。匿名集只算该面额还没提现的存款笔数（总存款减总提现）——存完等一等、同面额未提现存款变多后再提现，更难被对上；存完马上提现最容易被时间关联。',
              'Deposits are free — you pay gas; keep a little BNB for gas. Deposit address and denomination are public. The anonymity set counts only unwithdrawn deposits at that denomination (total deposits minus total withdrawals) — waiting for more unwithdrawn same-denomination deposits before withdrawing makes linking harder; withdrawing immediately is easiest to correlate by time.')}
          </p>
        </div>
        <button type="submit" disabled={busy || !configured} className={btnCls} style={btnStyle}>
          {!configured
            ? L('池合约未配置', 'POOL NOT CONFIGURED YET')
            : !props.account
              ? L('先连接钱包', 'CONNECT WALLET FIRST')
              : busy
                ? L('等钱包确认…不要关页面', 'WAITING FOR WALLET… DO NOT CLOSE')
                : L(`确认存入 ${denomLabel(denom)} BNB——钱包会弹窗`, `DEPOSIT ${denomLabel(denom)} BNB — WALLET WILL ASK TO CONFIRM`)}
        </button>
      </form>

      {/* My credentials */}
      <div className="border border-line bg-surface p-4 space-y-3">
        <div className="text-[12px] font-semibold uppercase">
          {L('我的凭证', 'MY CREDENTIALS')}
        </div>
        {notes.length === 0 ? (
          <p className="text-xs text-muted">
            {L('还没有凭证。存入一档后这里会出现一张对应面额的凭证。',
              'No credentials yet. Deposit a denomination and its credential appears here.')}
          </p>
        ) : (
          <div className="space-y-2">
            {notes.map((n) => (
              <div key={n.id}
                className="flex flex-wrap items-center justify-between gap-2 border border-line/50 px-3 py-2.5 text-xs">
                <span className="font-semibold tnum">
                  {denomLabel(BigInt(n.amount))} BNB
                  <span className="text-muted font-normal">
                    {' · '}
                    {n.status === 'unspent'
                      ? L('可用', 'unspent')
                      : n.status === 'spent'
                        ? L('已提现', 'withdrawn')
                        : L('待上链确认', 'pending confirmation')}
                    {n.index != null ? ` · #${n.index}` : ''}
                  </span>
                </span>
                <span className="flex gap-3">
                  {n.status === 'unspent' && (
                    <button type="button"
                      onClick={() => setSelectedNoteId(n.id)}
                      className="underline font-semibold uppercase">
                      {selectedNote?.id === n.id ? L('已选提现', 'SELECTED') : L('选它提现', 'WITHDRAW THIS')}
                    </button>
                  )}
                  <button type="button"
                    onClick={() => {
                      try {
                        setExportCode(exportFixedDenomCredential(n.id));
                      } catch (err) {
                        props.pushToast('error', L('导出失败', 'Export failed'),
                          plainErrorMessage(err, props.locale));
                      }
                    }}
                    className="underline font-semibold uppercase">
                    {L('导出备份码', 'EXPORT BACKUP')}
                  </button>
                </span>
              </div>
            ))}
          </div>
        )}
        {exportCode && (
          <div className="border border-accent bg-recessed p-4 space-y-2">
            <div className="text-xs font-semibold text-accent">
              {L('凭证备份码——等于私钥，谁拿到谁能提走这张凭证的钱',
                'CREDENTIAL BACKUP CODE — LIKE A PRIVATE KEY: ANYONE HOLDING IT CAN WITHDRAW THIS CREDENTIAL')}
            </div>
            <p className="text-[12px] text-muted leading-relaxed">
              {L('离线保存，别发聊天、别公开贴、别截图上云。换设备时在下面导入即可恢复。关页面前先复制保存。',
                'Store it offline. Do not send it in chat, post it publicly, or screenshot it to the cloud. Import it below to restore on another device. Copy it before closing this page.')}
            </p>
            <textarea readOnly value={exportCode} rows={3}
              className={inputCls + ' text-[12px] break-all'} />
            <button type="button" onClick={() => void copy(exportCode)}
              className="underline text-xs font-semibold uppercase">
              {L('复制备份码', 'COPY BACKUP CODE')}
            </button>
          </div>
        )}
        <form
          className="space-y-3 pt-1"
          onSubmit={(e) => {
            e.preventDefault();
            if (!props.vaultUnlocked) { props.onUnlockVault(); return; }
            void run(async () => {
              const res = await importFixedDenomCredential({ code: importCode });
              setImportCode('');
              props.pushToast(
                'success',
                res.spent
                  ? L('凭证已导入（已提现，仅作记录）', 'Credential imported (already withdrawn)')
                  : L('凭证已导入', 'Credential imported'),
                `${denomLabel(res.denominationWei)} BNB`
              );
            });
          }}
        >
          <div>
            <label className={labelCls}>{L('导入凭证备份码', 'IMPORT CREDENTIAL BACKUP CODE')}</label>
            <textarea value={importCode} onChange={(e) => setImportCode(e.target.value)} rows={2}
              placeholder={L('粘贴你离线保存的备份码', 'Paste the backup code you stored offline')}
              className={inputCls + ' text-[12px] break-all'} spellCheck={false} />
          </div>
          <button type="submit" disabled={busy || !configured || !importCode.trim()}
            className={btnCls} style={btnStyle}>
            {busy ? L('校验中…', 'VERIFYING…') : L('导入凭证', 'IMPORT CREDENTIAL')}
          </button>
        </form>
      </div>

      {/* Withdraw */}
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!guard()) return;
          if (!selectedNote) {
            props.pushToast('error', L('没有可用凭证', 'No unspent credential'));
            return;
          }
          const recip = withdrawTo.trim();
          if (!isAddress(recip) || /^0x0{40}$/i.test(recip)) {
            props.pushToast('error', L('收款地址无效', 'Invalid recipient address'));
            return;
          }
          if (relayerFeeWei == null || relayerFeeWei < MIN_FIXED_RELAYER_FEE_WEI) {
            props.pushToast('error',
              L('中继费低于最低 0.00012 BNB', 'Relayer fee below the 0.00012 BNB minimum'));
            return;
          }
          void run(async () => {
            const res = await fixedDenomWithdraw({
              walletProvider: props.walletProvider!,
              noteId: selectedNote.id,
              recipient: recip,
              relayerFeeWei,
              onProgress: setStatus,
            });
            props.pushToast(
              'success',
              res.viaRelayer
                ? L('已提现（中继提交）', 'Withdrawn (relayer-submitted)')
                : L('已提现（钱包自提交）', 'Withdrawn (wallet self-submitted)'),
              L('到账 ', 'Received ') + formatEther(res.recipientAmountWei) + ' BNB' +
                (res.txHash ? ' · ' + res.txHash.slice(0, 10) + '…' : '')
            );
          });
        }}
      >
        <div>
          <label className={labelCls}>
            {L('提现到地址（任意地址，建议用全新地址）', 'WITHDRAW TO (ANY ADDRESS — A FRESH ADDRESS IS BEST)')}
          </label>
          <input type="text" value={withdrawTo} onChange={(e) => setWithdrawTo(e.target.value)}
            placeholder={L('建议填一个从未用过的新地址，不要填存款地址', 'Use a brand-new address, not your deposit address')}
            className={inputCls + ' text-sm break-all'} spellCheck={false} autoComplete="off" />
          <p className="mt-1.5 text-[12px] text-muted leading-relaxed">
            {L('提到全新地址更难和存款对上；提到存款地址或常用地址，等于自己把关联公开。提现地址、面额和时间公开。',
              'A fresh address is harder to link to the deposit; withdrawing to your deposit address or a well-known address publishes the link yourself. Withdrawal address, denomination and time are public.')}
          </p>
        </div>
        <div>
          <label className={labelCls}>
            {L('中继费 (BNB，最低 0.00012)', 'RELAYER FEE (BNB, MIN 0.00012)')}
          </label>
          <input type="number" step="0.00001" min="0" value={relayerFee}
            onChange={(e) => setRelayerFee(e.target.value)} className={inputCls} />
        </div>
        {withdrawPreview && (
          <div className="border border-line/60 bg-surface p-3.5 text-xs space-y-1.5 tnum">
            <div className="flex items-center justify-between text-[12px] text-muted">
              <span>{L('凭证面额', 'Denomination')}</span>
              <span>{formatEther(withdrawPreview.denomination)} BNB</span>
            </div>
            <div className="flex items-center justify-between text-[12px] text-muted">
              <span>{L('协议费 0.1%', 'Protocol fee 0.1%')}</span>
              <span>−{formatEther(withdrawPreview.protocolFee)} BNB</span>
            </div>
            <div className="flex items-center justify-between text-[12px] text-muted">
              <span>{L('中继费', 'Relayer fee')}</span>
              <span>−{formatEther(withdrawPreview.relayerFee)} BNB</span>
            </div>
            <div className="flex items-center justify-between font-semibold">
              <span>{L('预计到账', 'Recipient receives')}</span>
              <span className="text-accent">{formatEther(withdrawPreview.received)} BNB</span>
            </div>
            {withdrawPreview.feeTooLow && (
              <p className="text-[12px] text-accent font-semibold">
                {L('中继费低于最低 0.00012 BNB，中继会拒绝。',
                  'Relayer fee is below the 0.00012 BNB minimum — the relayer will reject it.')}
              </p>
            )}
          </div>
        )}
        <button type="submit" disabled={busy || !configured || !selectedNote}
          className={btnCls} style={btnStyle}>
          {!configured
            ? L('池合约未配置', 'POOL NOT CONFIGURED YET')
            : !props.account
              ? L('先连接钱包', 'CONNECT WALLET FIRST')
              : busy
                ? L('生成证明并发送…不要关页面', 'PROVING & SENDING… DO NOT CLOSE')
                : selectedNote
                  ? L(`提现 ${denomLabel(BigInt(selectedNote.amount))} BNB 凭证`, `WITHDRAW ${denomLabel(BigInt(selectedNote.amount))} BNB CREDENTIAL`)
                  : L('没有可用凭证', 'NO UNSPENT CREDENTIAL')}
        </button>
      </form>
    </div>
  );
};
