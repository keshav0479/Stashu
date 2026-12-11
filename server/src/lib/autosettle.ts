import db, { getUnconsumedChangeProofs } from '../db/index.js';
import { resolveAddress } from './lnaddress.js';
import { meltWithRecovery, getMeltQuote } from './cashu.js';
import { decrypt, encrypt } from './encryption.js';

interface SettingsRow {
  pubkey: string;
  ln_address: string | null;
  auto_withdraw_threshold: number;
}

function logSettlement(
  sellerPubkey: string,
  status: 'success' | 'failed' | 'skipped',
  data: { amount?: number; fee?: number; net?: number; lnAddress?: string; error?: string }
) {
  db.prepare(
    `INSERT INTO settlement_log (seller_pubkey, status, amount_sats, fee_sats, net_sats, ln_address, error)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(
    sellerPubkey,
    status,
    data.amount || null,
    data.fee || null,
    data.net || null,
    data.lnAddress ? encrypt(data.lnAddress) : null,
    data.error || null
  );
}

/**
 * Try auto-settlement for a seller after a new payment comes in.
 * Runs in the background — errors are logged but never block the caller.
 */
export async function tryAutoSettle(sellerPubkey: string): Promise<void> {
  try {
    // 1. Check if seller has auto-settlement configured
    const settings = db
      .prepare('SELECT * FROM seller_settings WHERE pubkey = ?')
      .get(sellerPubkey) as SettingsRow | undefined;

    if (!settings?.ln_address || !settings.auto_withdraw_threshold) {
      return; // Auto-settlement not configured
    }

    // Decrypt LN address (stored encrypted at rest)
    const lnAddress = decrypt(settings.ln_address);

    // 2. Check current unclaimed balance
    const result = db
      .prepare(
        `SELECT SUM(s.price_sats) as total
         FROM payments p
         JOIN stashes s ON p.stash_id = s.id
         WHERE s.seller_pubkey = ? AND p.status = 'paid' AND p.claimed = 0 AND p.seller_token IS NOT NULL`
      )
      .get(sellerPubkey) as { total: number | null };

    const balance = result?.total || 0;

    // Include unconsumed change proofs in balance calculation
    const changeProofs = getUnconsumedChangeProofs(sellerPubkey);
    const changeSats = changeProofs.reduce((sum, cp) => sum + cp.amount_sats, 0);
    const totalBalance = balance + changeSats;

    if (totalBalance < settings.auto_withdraw_threshold) {
      return; // Below threshold — don't log, this is normal
    }

    console.log(
      `⚡ Auto-settlement triggered for ${sellerPubkey.substring(0, 8)}... ` +
        `(balance: ${totalBalance} sats, threshold: ${settings.auto_withdraw_threshold} sats)`
    );

    // 3. Get all unclaimed tokens
    const tokens = db
      .prepare(
        `SELECT p.id, p.seller_token
         FROM payments p
         JOIN stashes s ON p.stash_id = s.id
         WHERE s.seller_pubkey = ? AND p.status = 'paid' AND p.claimed = 0 AND p.seller_token IS NOT NULL`
      )
      .all(sellerPubkey) as Array<{ id: string; seller_token: string }>;

    if (tokens.length === 0 && changeProofs.length === 0) return;

    // 4. Resolve LN address: first get fee, then resolve for net amount
    let tempInvoice: string;
    try {
      tempInvoice = await resolveAddress(lnAddress, totalBalance);
    } catch (err) {
      const error = err instanceof Error ? err.message : 'Failed to resolve LN address';
      logSettlement(sellerPubkey, 'failed', {
        amount: totalBalance,
        lnAddress: lnAddress,
        error,
      });
      console.error('Auto-settlement: LN resolve failed:', error);
      return;
    }

    const tempQuote = await getMeltQuote(tempInvoice);

    if (!tempQuote.success || !tempQuote.feeSats) {
      logSettlement(sellerPubkey, 'failed', {
        amount: totalBalance,
        lnAddress: lnAddress,
        error: 'Failed to get fee estimate from mint',
      });
      return;
    }

    const netAmount = totalBalance - tempQuote.feeSats;
    if (netAmount <= 0) {
      logSettlement(sellerPubkey, 'skipped', {
        amount: totalBalance,
        fee: tempQuote.feeSats,
        lnAddress: lnAddress,
        error: `Balance ${totalBalance} too low to cover ${tempQuote.feeSats} fee`,
      });
      return;
    }

    // Re-resolve for the correct net amount
    let finalInvoice: string;
    try {
      finalInvoice = await resolveAddress(lnAddress, netAmount);
    } catch (err) {
      const error =
        err instanceof Error ? err.message : 'Failed to resolve LN address for net amount';
      logSettlement(sellerPubkey, 'failed', {
        amount: totalBalance,
        fee: tempQuote.feeSats,
        net: netAmount,
        lnAddress: lnAddress,
        error,
      });
      return;
    }

    // 5. Melt tokens to pay the invoice. The melt marks them claimed, keeps
    // the change and logs the payout, now or once the mint has answered
    const meltResult = await meltWithRecovery(
      {
        payments: tokens.map((t) => ({ id: t.id, token: decrypt(t.seller_token) })),
        changeProofs: changeProofs.map((cp) => ({ id: cp.id, token: decrypt(cp.token) })),
      },
      finalInvoice,
      sellerPubkey,
      'auto_settle',
      lnAddress
    );

    if (!meltResult.success) return;

    const redacted = lnAddress.includes('@')
      ? `***@${lnAddress.slice(lnAddress.indexOf('@') + 1)}`
      : '***';
    console.log(
      `✅ Auto-settlement complete: ${netAmount} sats sent to ${redacted} ` +
        `(fee: ${tempQuote.feeSats} sats, ${tokens.length} tokens claimed)`
    );
  } catch (error) {
    // Catch-all — never let auto-settlement errors propagate
    const errorMsg = error instanceof Error ? error.message : 'Unknown error';
    try {
      logSettlement(sellerPubkey, 'failed', { error: errorMsg });
    } catch {
      // If even logging fails, just console
    }
    console.error('Auto-settlement error:', error);
  }
}
