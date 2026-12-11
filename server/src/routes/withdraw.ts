import { Hono } from 'hono';
import db, { getUnconsumedChangeProofs } from '../db/index.js';
import { getMeltQuote, meltWithRecovery } from '../lib/cashu.js';
import { decrypt } from '../lib/encryption.js';
import { resolveAddress } from '../lib/lnaddress.js';
import type { AuthVariables } from '../middleware/auth.js';
import type {
  WithdrawQuoteResponse,
  WithdrawResponse,
  LnAddressResolveRequest,
  LnAddressResolveResponse,
  APIResponse,
} from '../../../shared/types.js';

export const withdrawRoutes = new Hono<{ Variables: AuthVariables }>();

// POST /api/withdraw/quote - Get fee estimate for Lightning withdrawal
withdrawRoutes.post('/quote', async (c) => {
  try {
    const pubkey = c.get('authedPubkey');
    const body = await c.req.json<{ invoice: string }>();

    if (!body.invoice) {
      return c.json<APIResponse<never>>({ success: false, error: 'invoice is required' }, 400);
    }

    // Get unclaimed tokens for this seller
    const tokens = db
      .prepare(
        `
      SELECT p.seller_token, s.price_sats
      FROM payments p
      JOIN stashes s ON p.stash_id = s.id
      WHERE s.seller_pubkey = ? AND p.status = 'paid' AND p.seller_token IS NOT NULL AND p.claimed = 0
    `
      )
      .all(pubkey) as Array<{ seller_token: string; price_sats: number }>;

    // Include unconsumed change proofs in balance
    const changeProofs = getUnconsumedChangeProofs(pubkey);
    const changeSatsTotal = changeProofs.reduce((sum, cp) => sum + cp.amount_sats, 0);

    if (tokens.length === 0 && changeProofs.length === 0) {
      return c.json<APIResponse<never>>(
        { success: false, error: 'No unclaimed earnings to withdraw' },
        400
      );
    }

    const totalSats = tokens.reduce((sum, t) => sum + t.price_sats, 0) + changeSatsTotal;

    // Get fee estimate from mint
    const quoteResult = await getMeltQuote(body.invoice);
    if (!quoteResult.success) {
      return c.json<APIResponse<never>>(
        { success: false, error: quoteResult.error || 'Failed to get fee estimate' },
        400
      );
    }

    const feeSats = quoteResult.feeSats || 0;
    const invoiceAmountSats = quoteResult.amountSats || 0;

    return c.json<APIResponse<WithdrawQuoteResponse>>({
      success: true,
      data: {
        totalSats,
        feeSats,
        netSats: totalSats - feeSats,
        invoiceAmountSats,
      },
    });
  } catch (error) {
    console.error('Error getting withdraw quote:', error);
    return c.json<APIResponse<never>>(
      { success: false, error: 'Failed to get withdrawal quote' },
      500
    );
  }
});

// POST /api/withdraw/execute - Execute Lightning withdrawal
withdrawRoutes.post('/execute', async (c) => {
  try {
    const pubkey = c.get('authedPubkey');
    const body = await c.req.json<{ invoice: string; lnAddress?: string }>();

    if (!body.invoice) {
      return c.json<APIResponse<never>>({ success: false, error: 'invoice is required' }, 400);
    }

    // Get unclaimed tokens for this seller
    const tokenRows = db
      .prepare(
        `
      SELECT p.id as payment_id, p.seller_token, s.price_sats
      FROM payments p
      JOIN stashes s ON p.stash_id = s.id
      WHERE s.seller_pubkey = ? AND p.status = 'paid' AND p.seller_token IS NOT NULL AND p.claimed = 0
    `
      )
      .all(pubkey) as Array<{
      payment_id: string;
      seller_token: string;
      price_sats: number;
    }>;

    // Include unconsumed change proofs
    const changeProofs = getUnconsumedChangeProofs(pubkey);

    if (tokenRows.length === 0 && changeProofs.length === 0) {
      return c.json<APIResponse<never>>(
        { success: false, error: 'No unclaimed earnings to withdraw' },
        400
      );
    }

    const destination =
      body.lnAddress ||
      `${body.invoice.substring(0, 10)}...${body.invoice.substring(body.invoice.length - 10)}`;

    // Melt all tokens (payments + change proofs) to Lightning. The melt marks
    // them claimed, keeps the change and logs the payout once the mint has paid
    const meltResult = await meltWithRecovery(
      {
        payments: tokenRows.map((r) => ({ id: r.payment_id, token: decrypt(r.seller_token) })),
        changeProofs: changeProofs.map((cp) => ({ id: cp.id, token: decrypt(cp.token) })),
      },
      body.invoice,
      pubkey,
      'manual_withdraw',
      destination
    );

    if (meltResult.pending) {
      // Not a failure: the payout may still go through, and is settled when
      // the mint knows
      return c.json<APIResponse<never>>({ success: false, error: meltResult.error! }, 409);
    }

    if (!meltResult.success) {
      return c.json<APIResponse<never>>(
        { success: false, error: meltResult.error || 'Lightning withdrawal failed' },
        400
      );
    }

    return c.json<APIResponse<WithdrawResponse>>({
      success: true,
      data: {
        paid: true,
        feeSats: meltResult.feeSats || 0,
        preimage: meltResult.preimage || '',
      },
    });
  } catch (error) {
    console.error('Error executing withdrawal:', error);
    return c.json<APIResponse<never>>({ success: false, error: 'Withdrawal failed' }, 500);
  }
});

// POST /api/withdraw/resolve-address - Resolve a Lightning address to a BOLT11 invoice
withdrawRoutes.post('/resolve-address', async (c) => {
  try {
    const body = await c.req.json<LnAddressResolveRequest>();

    if (!body.address || !body.amountSats) {
      return c.json<APIResponse<never>>(
        { success: false, error: 'address and amountSats are required' },
        400
      );
    }

    // Check if it's a Lightning address format (user@domain)
    if (!body.address.includes('@')) {
      return c.json<APIResponse<never>>(
        { success: false, error: 'Invalid Lightning address format. Expected user@domain.com' },
        400
      );
    }

    const invoice = await resolveAddress(body.address, body.amountSats);

    return c.json<APIResponse<LnAddressResolveResponse>>({
      success: true,
      data: { invoice },
    });
  } catch (error) {
    console.error('Error resolving Lightning address:', error);
    return c.json<APIResponse<never>>(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Failed to resolve Lightning address',
      },
      400
    );
  }
});
