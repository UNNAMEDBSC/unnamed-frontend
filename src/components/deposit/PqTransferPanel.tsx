import React, { useCallback, useEffect, useState } from 'react';
import { formatEther, isAddress } from 'ethers';
import type { Eip1193Provider } from '@/types/protocol';
import {
  PQ_TRANSFER_VAULT_ADDRESS,
  createPqTransferKey,
  parsePqTransferKey,
  storePqTransferKey,
  loadPqTransferKey,
  pqTransferBalance,
  pqTransferDeposit,
  pqTransferKeyBackupJson,
  pqTransferSend,
  type PqTransferKey,
} from '@/adapters/pqTransfer';
import { plainErrorMessage } from '@/lib/plainError';

interface Props {
  locale: 'zh' | 'en';
  account: string | null;
  walletProvider: Eip1193Provider | null;
  onConnect: () => void;
  pushToast: (kind: 'success' | 'error', title: string, body?: string) => void;
}

const short = (hex: string) => `${hex.slice(0, 10)}…${hex.slice(-6)}`;

/** PQ transfer tab (BSC only): BNB held under an ML-DSA-65 key;
 *  transferring out needs a post-quantum signature binding recipient,
 *  amount, nonce and expiry. Amounts/addresses are public — this
 *  hardens authorization, it is not privacy. */
export const PqTransferPanel: React.FC<Props> = (props) => {
  const zh = props.locale === 'zh';
  const L = (z: string, e: string) => (zh ? z : e);
  const [key, setKey] = useState<PqTransferKey | null>(() => loadPqTransferKey());
  const [balanceWei, setBalanceWei] = useState<bigint | null>(null);
  const [busy, setBusy] = useState(false);
  const [depositAmount, setDepositAmount] = useState('0.01');
  const [sendAmount, setSendAmount] = useState('0.01');
  const [recipient, setRecipient] = useState('');
  const [showBackup, setShowBackup] = useState(false);
  const [importText, setImportText] = useState('');

  const refresh = useCallback(async () => {
    if (!key) { setBalanceWei(null); return; }
    try {
      const { balanceWei: bal } = await pqTransferBalance(key.keyHash);
      setBalanceWei(bal);
    } catch { /* keep last known balance */ }
  }, [key]);

  useEffect(() => { void refresh(); }, [refresh]);

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await fn();
      await refresh();
    } catch (err) {
      props.pushToast('error', L('操作失败', 'Failed'), plainErrorMessage(err, props.locale));
    } finally {
      setBusy(false);
    }
  };

  const guardWallet = (): boolean => {
    if (!props.account || !props.walletProvider) { props.onConnect(); return false; }
    return true;
  };

  /** Overwrite guard shared by create + import. Re-reads the old
   *  key's on-chain balance at decision time; if that read fails we
   *  do NOT overwrite (unknown balance may be non-zero). */
  const confirmOverwrite = async (): Promise<boolean> => {
    if (!key) return true;
    let bal: bigint;
    try {
      bal = (await pqTransferBalance(key.keyHash)).balanceWei;
      setBalanceWei(bal);
    } catch {
      props.pushToast(
        'error',
        L('没覆盖旧钥匙', 'Old key not overwritten'),
        L(
          '读不到旧钥匙的链上余额（网络问题），为安全起见没有覆盖。等网络恢复再试。',
          'Could not read the old key balance on-chain (network problem), so nothing was overwritten. Retry when the network is back.'
        )
      );
      return false;
    }
    if (bal > 0n)
      return window.confirm(L(
        `警告：当前钥匙下还有 ${formatEther(bal)} BNB。覆盖旧钥匙后，这笔余额将永远无法转出（除非你已单独导出旧钥匙备份）。确定覆盖？`,
        `Warning: this key still holds ${formatEther(bal)} BNB. Overwriting it strands that balance forever (unless you exported the old key backup separately). Overwrite anyway?`
      ));
    return window.confirm(L(
      '当前钥匙余额为 0。覆盖旧钥匙后旧钥匙无法恢复（除非已单独导出备份）。确定继续？',
      'Current key balance is 0. Overwriting cannot be undone (unless you exported its backup separately). Continue?'
    ));
  };

  const handleCreateKey = () => {
    void run(async () => {
      if (!(await confirmOverwrite())) return;
      const k = await createPqTransferKey();
      setKey(k);
      setShowBackup(true);
      props.pushToast('success', L('抗量子钥匙已生成', 'PQ key created'), short(k.keyHash));
    });
  };

  const handleImport = () => {
    void run(async () => {
      const parsed = parsePqTransferKey(importText.trim());
      if (key && parsed.keyHash === key.keyHash) {
        props.pushToast('success', L('这已经是当前钥匙', 'That is already the current key'), short(parsed.keyHash));
        setImportText('');
        return;
      }
      if (!(await confirmOverwrite())) return;
      const k = storePqTransferKey(parsed);
      setKey(k);
      setImportText('');
      props.pushToast('success', L('钥匙已导入', 'Key imported'), short(k.keyHash));
    });
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      props.pushToast('success', L('已复制', 'Copied'));
    } catch {
      props.pushToast('error', L('复制失败，手动选中复制', 'Copy failed — select and copy manually'));
    }
  };

  const recipientValid = isAddress(recipient.trim()) && !/^0x0{40}$/i.test(recipient.trim());
  const balanceLabel = balanceWei == null ? '—' : formatEther(balanceWei);

  const inputCls =
    'w-full px-3.5 py-3 border border-line bg-surface text-base font-semibold tnum text-ink focus:outline-none focus:border-accent';
  const labelCls = 'block text-[12px] text-muted uppercase mb-1.5';
  const ctaCls =
    'w-full py-3.5 px-3 min-h-[48px] text-xs font-semibold tracking-[0.040em] sm:tracking-[0.060em] uppercase leading-snug disabled:opacity-40';

  return (
    <div className="max-w-xl space-y-5">
      <div className="border border-line/50 border-l-2 border-l-accent bg-recessed p-3.5 text-[12px] leading-relaxed">
        <div className="font-semibold text-ink">
          {L('抗量子转账 · ML-DSA-65 签名授权', 'PQ TRANSFER · ML-DSA-65 AUTHORIZED')}
        </div>
        <p className="mt-1 text-muted">
          {L(
            'BNB 存进金库记在你的抗量子钥匙名下。转出必须用这把钥匙签名，签名绑死收款地址、金额和过期时间——量子计算机伪造不了授权，也改不了收款人。存取金额和地址公开，这是授权加固，不是隐私。',
            'BNB sits in the vault under your post-quantum key. Moving it out requires an ML-DSA-65 signature binding recipient, amount and expiry — a quantum computer cannot forge it or change the recipient. Amounts and addresses are public: this hardens authorization, it is not privacy.'
          )}
        </p>
        <p className="mt-1.5 text-muted break-all">
          {L('金库', 'Vault')}: {PQ_TRANSFER_VAULT_ADDRESS}
        </p>
      </div>

      <div className="border border-line bg-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[12px] font-semibold uppercase">
            {L('我的抗量子钥匙', 'MY PQ KEY')}
          </span>
          {key && (
            <span className="text-[12px] text-muted tnum break-all">{short(key.keyHash)}</span>
          )}
        </div>
        {key ? (
          <>
            <div className="grid grid-cols-2 border border-line divide-x divide-line">
              <div className="p-3.5">
                <div className="text-[12px] text-muted uppercase">{L('金库余额', 'VAULT BALANCE')}</div>
                <div className="text-lg font-bold text-accent tnum mt-1 break-all">{balanceLabel} BNB</div>
              </div>
              <div className="p-3.5">
                <div className="text-[12px] text-muted uppercase">{L('钥匙指纹', 'KEY HASH')}</div>
                <div className="text-sm font-semibold tnum mt-1.5 break-all">{short(key.keyHash)}</div>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => void refresh()} disabled={busy}
                className="px-3 py-2 min-h-[40px] border border-line text-[12px] font-semibold uppercase disabled:opacity-40">
                {L('刷新余额', 'Refresh')}
              </button>
              <button type="button" onClick={() => setShowBackup((v) => !v)}
                className="px-3 py-2 min-h-[40px] border border-line text-[12px] font-semibold uppercase">
                {L('导出备份', 'Export backup')}
              </button>
              <button type="button" onClick={handleCreateKey} disabled={busy}
                className="px-3 py-2 min-h-[40px] border border-line text-[12px] font-semibold uppercase disabled:opacity-40">
                {L('生成新钥匙', 'New key')}
              </button>
            </div>
            {showBackup && (
              <div className="space-y-2">
                <p className="text-[12px] text-accent font-semibold leading-relaxed">
                  {L('钥匙只存本机。丢了钥匙，金库里的钱永远取不出来。把备份存到安全的地方，不要发给任何人。',
                     'The key lives only on this device. Lose it and the vault balance is gone forever. Store the backup somewhere safe; never share it.')}
                </p>
                <textarea readOnly value={pqTransferKeyBackupJson(key)} rows={5}
                  className="w-full px-3 py-2.5 border border-line bg-bg text-[12px] text-ink break-all focus:outline-none" />
                <button type="button" onClick={() => void copy(pqTransferKeyBackupJson(key))}
                  className="px-3 py-2 min-h-[40px] border border-line text-[12px] font-semibold uppercase">
                  {L('复制备份', 'Copy backup')}
                </button>
              </div>
            )}
          </>
        ) : (
          <>
            <p className="text-[12px] text-muted leading-relaxed">
              {L('还没有钥匙。生成一把 ML-DSA-65 抗量子钥匙，存在本机浏览器里。',
                 'No key yet. Generate an ML-DSA-65 post-quantum key, stored in this browser.')}
            </p>
            <button type="button" onClick={handleCreateKey} disabled={busy} className={ctaCls}
              style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}>
              {L('生成抗量子钥匙', 'Generate PQ key')}
            </button>
          </>
        )}
        <div className="border-t border-line/40 pt-3 space-y-2">
          <label className={labelCls}>{L('导入钥匙备份', 'IMPORT KEY BACKUP')}</label>
          <textarea value={importText} onChange={(e) => setImportText(e.target.value)} rows={2}
            placeholder={L('粘贴备份 JSON', 'Paste backup JSON')}
            className="w-full px-3 py-2.5 border border-line bg-bg text-[12px] text-ink break-all focus:outline-none focus:border-accent" />
          <button type="button" onClick={handleImport} disabled={busy || !importText.trim()}
            className="px-3 py-2 min-h-[40px] border border-line text-[12px] font-semibold uppercase disabled:opacity-40">
            {L('导入', 'Import')}
          </button>
        </div>
      </div>

      {key && (
        <>
          <form className="space-y-4" onSubmit={(e) => {
            e.preventDefault();
            if (!guardWallet()) return;
            void run(async () => {
              const res = await pqTransferDeposit({
                walletProvider: props.walletProvider!, key, amountBnb: depositAmount,
              });
              props.pushToast('success', L('存入成功', 'Deposited'), `${depositAmount} BNB • ${res.txHash.slice(0, 10)}…`);
            });
          }}>
            <div>
              <label className={labelCls}>{L('存入金额', 'DEPOSIT AMOUNT')} (BNB)</label>
              <input type="number" step="0.001" min="0" value={depositAmount}
                onChange={(e) => setDepositAmount(e.target.value)} className={inputCls} />
              <p className="mt-1.5 text-[12px] text-muted">
                {L('从连接的钱包存入，记在这把钥匙名下。存入免费，只付链上 gas。',
                   'Deposits from the connected wallet, credited to this key. No fee, only gas.')}
              </p>
            </div>
            <button type="submit" disabled={busy} className={ctaCls}
              style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}>
              {!props.account ? L('先连接钱包', 'Connect wallet first')
                : busy ? L('处理中…', 'Working…') : L('存入抗量子金库', 'Deposit to PQ vault')}
            </button>
          </form>

          <form className="space-y-4 border-t border-line/40 pt-5" onSubmit={(e) => {
            e.preventDefault();
            if (!guardWallet()) return;
            if (!recipientValid) {
              props.pushToast('error', L('收款地址无效', 'Invalid recipient'));
              return;
            }
            void run(async () => {
              const res = await pqTransferSend({
                walletProvider: props.walletProvider!, key,
                recipient: recipient.trim(), amountBnb: sendAmount,
              });
              props.pushToast('success', L('抗量子转账成功', 'PQ transfer sent'),
                `${sendAmount} BNB → ${short(recipient.trim())} • ${res.txHash.slice(0, 10)}…`);
            });
          }}>
            <div>
              <label className={labelCls}>{L('收款地址', 'RECIPIENT')}</label>
              <input type="text" value={recipient} onChange={(e) => setRecipient(e.target.value)}
                placeholder="0x…" autoComplete="off" spellCheck={false}
                className="w-full px-3.5 py-3 border border-line bg-surface text-sm font-semibold break-all text-ink focus:outline-none focus:border-accent" />
              {recipient !== '' && !recipientValid && (
                <p className="mt-1.5 text-[12px] text-accent font-semibold">{L('地址无效', 'Invalid address')}</p>
              )}
            </div>
            <div>
              <div className="flex items-center justify-between text-[12px] text-muted uppercase mb-1.5">
                <span>{L('转出金额', 'AMOUNT')} (BNB)</span>
                {balanceWei != null && (
                  <button type="button" onClick={() => setSendAmount(formatEther(balanceWei))}
                    className="underline text-ink tnum">
                    MAX: {balanceLabel}
                  </button>
                )}
              </div>
              <input type="number" step="0.001" min="0" value={sendAmount}
                onChange={(e) => setSendAmount(e.target.value)} className={inputCls} />
            </div>
            <div className="border border-line/60 bg-surface p-3.5 text-[12px] text-muted leading-relaxed space-y-1.5">
              <p>{L('本机用抗量子钥匙签名，钱包只负责提交。改收款人、改金额、过期、重放都会被合约拒绝。',
                     'Signed locally with your PQ key; the wallet only submits. Changed recipient/amount, expiry and replay are rejected on-chain.')}</p>
              <p>{L('当前主网用软件验签，一笔约 975 万 gas（约 0.0005 BNB）；Hooke 预编译激活后自动切换，gas 大幅下降。',
                     'Software verification on mainnet today: ~9.75M gas per transfer (~0.0005 BNB). Switches to the Hooke precompile automatically once active.')}</p>
            </div>
            <button type="submit" disabled={busy} className={ctaCls}
              style={{ backgroundColor: 'var(--cta-bg)', color: 'var(--cta-ink)' }}>
              {!props.account ? L('先连接钱包', 'Connect wallet first')
                : busy ? L('签名提交中…', 'Signing & submitting…') : L('签名转出', 'Sign & transfer')}
            </button>
          </form>
        </>
      )}
    </div>
  );
};
