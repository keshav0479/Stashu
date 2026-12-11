import { Hono } from 'hono';
import { createHash, randomBytes } from 'crypto';
import db from '../db/index.js';
import { getTokenValuation, verifyAndSwapToken } from '../lib/cashu.js';
import { checkLostSwap, LOST_SWAP_SECONDS } from '../lib/recovery.js';
import { encrypt, decrypt } from '../lib/encryption.js';
import { tryAutoSettle } from '../lib/autosettle.js';
import { rateLimit } from '../middleware/ratelimit.js';
import type {
  StashProofSecret,
  UnlockRequest,
  UnlockResponse,
  APIResponse,
} from '../../../shared/types.js';
import { DEFAULT_DOWNLOAD_WINDOW_SECONDS } from '../../../shared/types.js';
import type { StashRow, PaymentRow } from '../db/types.js';

export const unlockRoutes = new Hono();

const PAYMENT_CHECKING =
  'We’re checking with the mint whether your token went through. Keep this page open, it unlocks by itself. You won’t be charged twice.';

function decryptPreviewSecret(value: string | null): StashProofSecret | undefined {
  return value ? (JSON.parse(decrypt(value)) as StashProofSecret) : undefined;
}

// POST /api/unlock/:id - Unlock a stash with Cashu token
unlockRoutes.post('/:id', async (c) => {
  try {
    const stashId = c.req.param('id');
    const body = await c.req.json<UnlockRequest>();

    if (!body.token) {
      return c.json<APIResponse<never>>(
        {
          success: false,
          error: 'Token is required',
        },
        400
      );
    }

    // Get stash details
    const stashStmt = db.prepare(`
      SELECT id, blob_url, blob_sha256, secret_key, preview_secret, file_name, price_sats, seller_pubkey, download_window_seconds
      FROM stashes WHERE id = ?
    `);
    const stash = stashStmt.get(stashId) as Pick<
      StashRow,
      | 'id'
      | 'blob_url'
      | 'blob_sha256'
      | 'secret_key'
      | 'preview_secret'
      | 'file_name'
      | 'price_sats'
      | 'seller_pubkey'
      | 'download_window_seconds'
    > | null;

    if (!stash) {
      return c.json<APIResponse<never>>(
        {
          success: false,
          error: 'Stash not found',
        },
        404
      );
    }

    const windowSeconds = stash.download_window_seconds ?? DEFAULT_DOWNLOAD_WINDOW_SECONDS;

    // Create payment ID from full token hash (for idempotency)
    const tokenHash = createHash('sha256').update(body.token).digest('hex');
    const paymentId = `${stashId}-${tokenHash}`;

    // Check if payment already exists
    let existingPayment = db
      .prepare('SELECT * FROM payments WHERE id = ?')
      .get(paymentId) as PaymentRow | null;

    // A swap that got no answer: once no request can still be on its way, ask
    // the mint what it did. If it took nothing, the token is still good and is
    // swapped again below on the same row.
    let retrySwap = false;
    if (
      existingPayment?.status === 'pending' &&
      existingPayment.created_at < Math.floor(Date.now() / 1000) - LOST_SWAP_SECONDS
    ) {
      let outcome: 'paid' | 'unsigned' | null = null;
      try {
        outcome = await checkLostSwap({ ...existingPayment, seller_pubkey: stash.seller_pubkey });
      } catch (error) {
        console.error('Lost swap check failed:', error);
      }
      if (outcome === 'paid') {
        existingPayment = db
          .prepare('SELECT * FROM payments WHERE id = ?')
          .get(paymentId) as PaymentRow;
      } else if (outcome === 'unsigned') {
        retrySwap = true;
      }
    }

    if (existingPayment && !retrySwap) {
      if (existingPayment.status === 'paid') {
        // Already paid - return the key (idempotent). Regenerate the claim token if
        // missing/expired. NOTE: re-submitting the original payment token deliberately
        // grants a fresh window past expiry — proof-of-payment recovery, intentionally
        // softer than GET /claim's hard 410. Don't "fix" this mismatch.
        let claimToken = existingPayment.claim_token;
        let claimExpiresAt = existingPayment.claim_expires_at;
        const now = Math.floor(Date.now() / 1000);
        if (
          !claimToken ||
          !existingPayment.claim_expires_at ||
          existingPayment.claim_expires_at < now
        ) {
          claimToken = randomBytes(32).toString('hex');
          claimExpiresAt = now + windowSeconds;
          db.prepare(`UPDATE payments SET claim_token = ?, claim_expires_at = ? WHERE id = ?`).run(
            claimToken,
            claimExpiresAt,
            paymentId
          );
        }
        return c.json<APIResponse<UnlockResponse>>({
          success: true,
          data: {
            secretKey: decrypt(stash.secret_key),
            blobUrl: decrypt(stash.blob_url),
            blobSha256: stash.blob_sha256 ?? undefined,
            fileName: decrypt(stash.file_name),
            previewSecret: decryptPreviewSecret(stash.preview_secret),
            claimToken,
            claimExpiresAt: claimExpiresAt ?? undefined,
          },
        });
      } else if (existingPayment.status === 'pending') {
        return c.json<APIResponse<never>>({ success: false, error: PAYMENT_CHECKING }, 409);
      } else {
        return c.json<APIResponse<never>>(
          {
            success: false,
            error: 'Previous payment failed, try with a new token',
          },
          400
        );
      }
    }

    // Reject tokens that would not credit exactly the price before any swap:
    // overpayment is swept to the seller in full with no change path back to
    // the buyer, and a token netting less than the price after mint input fees
    // (NUT-02) would credit less than the recorded earnings and break withdrawal.
    const valuation = await getTokenValuation(body.token);
    if (!valuation) {
      return c.json<APIResponse<never>>({ success: false, error: 'Invalid Cashu token' }, 400);
    }
    if (valuation.receivableSats !== stash.price_sats) {
      const feeSats = valuation.valueSats - valuation.receivableSats;
      return c.json<APIResponse<never>>(
        {
          success: false,
          error:
            feeSats > 0
              ? `Token is worth ${valuation.valueSats} sats but credits ${valuation.receivableSats} after the mint's ${feeSats}-sat receive fee. The price is ${stash.price_sats}, send ${stash.price_sats} sats plus the fee.`
              : `Token is worth ${valuation.valueSats} sats but the price is ${stash.price_sats}. Send exactly ${stash.price_sats} sats.`,
        },
        400
      );
    }

    // Create pending payment record, or start the same one over
    if (retrySwap) {
      // Only one request may start it over; a second one waits like any other.
      const restarted = db
        .prepare(
          `UPDATE payments SET created_at = unixepoch(), keyset_id = NULL, counter_start = NULL,
             counter_count = NULL
           WHERE id = ? AND status = 'pending' AND created_at = ?`
        )
        .run(paymentId, existingPayment!.created_at);
      if (restarted.changes === 0) {
        return c.json<APIResponse<never>>({ success: false, error: PAYMENT_CHECKING }, 409);
      }
    } else {
      db.prepare(
        `
      INSERT INTO payments (id, stash_id, status, token_hash)
      VALUES (?, ?, 'pending', ?)
    `
      ).run(paymentId, stashId, tokenHash);
    }

    // Verify and swap the token
    const swapResult = await verifyAndSwapToken(body.token, stash.price_sats, paymentId);

    if (!swapResult.success && swapResult.uncertain) {
      // The mint may have taken the token: keep the row pending until it says.
      return c.json<APIResponse<never>>({ success: false, error: PAYMENT_CHECKING }, 409);
    }
    if (!swapResult.success) {
      // Mark payment as failed
      db.prepare(`UPDATE payments SET status = 'failed' WHERE id = ?`).run(paymentId);
      return c.json<APIResponse<never>>(
        {
          success: false,
          error: 'Token verification failed',
        },
        400
      );
    }

    // Mark payment as successful and store seller token
    if (!swapResult.sellerToken) {
      db.prepare(`UPDATE payments SET status = 'failed' WHERE id = ?`).run(paymentId);
      return c.json<APIResponse<never>>(
        { success: false, error: 'Token swap succeeded but no seller token was returned' },
        500
      );
    }

    const claimToken = randomBytes(32).toString('hex');
    const claimExpiresAt = Math.floor(Date.now() / 1000) + windowSeconds;

    db.prepare(
      `
      UPDATE payments
      SET status = 'paid', seller_token = ?, claim_token = ?, claim_expires_at = ?, paid_at = unixepoch()
      WHERE id = ?
    `
    ).run(encrypt(swapResult.sellerToken), claimToken, claimExpiresAt, paymentId);

    // Trigger auto-settlement check (fire-and-forget)
    tryAutoSettle(stash.seller_pubkey).catch((err) =>
      console.error('Auto-settle failed:', err instanceof Error ? err.message : err)
    );

    // Return the secret key and blob URL
    return c.json<APIResponse<UnlockResponse>>({
      success: true,
      data: {
        secretKey: decrypt(stash.secret_key),
        blobUrl: decrypt(stash.blob_url),
        blobSha256: stash.blob_sha256 ?? undefined,
        fileName: decrypt(stash.file_name),
        previewSecret: decryptPreviewSecret(stash.preview_secret),
        claimToken,
        claimExpiresAt,
      },
    });
  } catch (error) {
    console.error('Error unlocking stash:', error);
    return c.json<APIResponse<never>>(
      {
        success: false,
        error: 'Failed to process unlock',
      },
      500
    );
  }
});

// GET /api/unlock/:id/claim?token=xxx - Re-download with a claim token
unlockRoutes.get('/:id/claim', rateLimit(60_000, 10, '/api/unlock/claim'), async (c) => {
  const stashId = c.req.param('id');
  const claimToken = c.req.query('token');

  if (!claimToken || !/^[0-9a-f]{64}$/.test(claimToken)) {
    return c.json<APIResponse<never>>(
      { success: false, error: 'Missing or invalid claim token' },
      400
    );
  }

  const payment = db
    .prepare(
      `SELECT claim_expires_at FROM payments WHERE stash_id = ? AND claim_token = ? AND status = 'paid'`
    )
    .get(stashId, claimToken) as Pick<PaymentRow, 'claim_expires_at'> | null;

  if (!payment) {
    return c.json<APIResponse<never>>({ success: false, error: 'Invalid claim token' }, 404);
  }

  if (!payment.claim_expires_at || payment.claim_expires_at < Math.floor(Date.now() / 1000)) {
    return c.json<APIResponse<never>>({ success: false, error: 'Claim token has expired' }, 410);
  }

  const stash = db
    .prepare(
      'SELECT secret_key, blob_url, blob_sha256, preview_secret, file_name FROM stashes WHERE id = ?'
    )
    .get(stashId) as Pick<
    StashRow,
    'secret_key' | 'blob_url' | 'blob_sha256' | 'preview_secret' | 'file_name'
  > | null;

  if (!stash) {
    return c.json<APIResponse<never>>({ success: false, error: 'Stash not found' }, 404);
  }

  return c.json<APIResponse<UnlockResponse>>({
    success: true,
    data: {
      secretKey: decrypt(stash.secret_key),
      blobUrl: decrypt(stash.blob_url),
      blobSha256: stash.blob_sha256 ?? undefined,
      fileName: decrypt(stash.file_name),
      previewSecret: decryptPreviewSecret(stash.preview_secret),
      claimExpiresAt: payment.claim_expires_at,
    },
  });
});
