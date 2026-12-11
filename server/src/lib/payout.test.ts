/**
 * Tests for the money paths that end at the mint: Lightning payments being
 * minted, Cashu tokens being swapped, and withdrawals being melted.
 *
 * The mint is a fake one in this process (see ../test/fakeMint.ts), so the
 * real wallet code and cashu-ts run against real signatures. Each test breaks
 * the mint in one way - a lost request, a lost reply, a payout still in
 * flight, a token spent elsewhere - and checks that no sats are lost or locked.
 *
 * Run with: npm test --workspace=server
 */

if (!process.env.TOKEN_ENCRYPTION_KEY) {
  const { randomBytes } = await import('node:crypto');
  process.env.TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('hex');
}
process.env.DB_PATH = ':memory:';
process.env.MINT_URL = 'https://mint.test';
process.env.CASHU_REQUEST_TIMEOUT_MS = '25';

import { after, beforeEach, describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { getDecodedToken } from '@cashu/cashu-ts';
import { createFakeMint } from '../test/fakeMint.js';
import type { AuthVariables } from '../middleware/auth.js';

const SELLER = 'a'.repeat(64);
const originalFetch = globalThis.fetch;
const mint = createFakeMint(process.env.MINT_URL);
globalThis.fetch = mint.fetch;

// Only the Lightning address lookup is replaced; every mint call is real
mock.module('./lnaddress.js', {
  namedExports: {
    resolveAddress: async (_address: string, sats: number) => `lnbc-test-${sats}`,
  },
});

const db = (await import('../db/index.js')).default;
const { encrypt, decrypt } = await import('./encryption.js');
const { payRoutes } = await import('../routes/pay.js');
const { unlockRoutes } = await import('../routes/unlock.js');
const { withdrawRoutes } = await import('../routes/withdraw.js');
const { recoverPendingMelts, recoverMintFailures, recoverLostSwaps } =
  await import('./recovery.js');
const { tryAutoSettle } = await import('./autosettle.js');

const app = new Hono<{ Variables: AuthVariables }>();
app.use('/api/withdraw/*', async (c, next) => {
  c.set('authedPubkey', SELLER);
  await next();
});
app.route('/api/pay', payRoutes);
app.route('/api/unlock', unlockRoutes);
app.route('/api/withdraw', withdrawRoutes);

let serial = 0;

function insertStash(priceSats: number): string {
  const id = `stash-${++serial}`;
  db.prepare(
    `INSERT INTO stashes (id, blob_url, secret_key, seller_pubkey, price_sats, title, file_name, file_size)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    encrypt('https://blossom.example.com/blob'),
    encrypt(`key-${id}`),
    SELLER,
    priceSats,
    encrypt('Title'),
    encrypt('file.zip'),
    2048
  );
  return id;
}

/** A sale already credited to the seller: a paid payment holding a real token. */
function insertSale(sats: number): { id: string; token: string } {
  const stashId = insertStash(sats);
  const id = `${stashId}-payment`;
  const token = mint.token(sats);
  db.prepare(
    `INSERT INTO payments (id, stash_id, status, token_hash, seller_token) VALUES (?, ?, 'paid', ?, ?)`
  ).run(id, stashId, id, encrypt(token));
  return { id, token };
}

interface PaymentState {
  status: string;
  claimed: number;
  seller_token: string | null;
}
const payment = (id: string) =>
  db.prepare('SELECT status, claimed, seller_token FROM payments WHERE id = ?').get(id) as
    | PaymentState
    | undefined;

const melts = () =>
  db.prepare('SELECT quote_id, status FROM pending_melts ORDER BY id').all() as Array<{
    quote_id: string;
    status: string;
  }>;

const changeSats = () =>
  (
    db.prepare('SELECT SUM(amount_sats) AS sats FROM change_proofs WHERE consumed = 0').get() as {
      sats: number | null;
    }
  ).sats ?? 0;

const settlements = () =>
  (
    db.prepare('SELECT status FROM settlement_log ORDER BY id').all() as Array<{ status: string }>
  ).map((row) => row.status);

async function withdraw(sats: number) {
  const response = await app.request('/api/withdraw/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ invoice: `lnbc-test-${sats}` }),
  });
  return { status: response.status, body: await response.json() };
}

/** A buyer asks for a Lightning invoice, pays it, and polls once. */
async function payByLightning(stashId: string) {
  const invoice = await app.request(`/api/pay/${stashId}/invoice`, { method: 'POST' });
  const { quoteId } = (await invoice.json()).data as { quoteId: string };
  mint.payMintQuote(quoteId);
  return { quoteId, paymentId: `ln-${quoteId}`, poll: () => pollPayment(stashId, quoteId) };
}

async function pollPayment(stashId: string, quoteId: string) {
  const response = await app.request(`/api/pay/${stashId}/status/${quoteId}`);
  return { status: response.status, body: await response.json() };
}

async function unlock(stashId: string, token: string) {
  const response = await app.request(`/api/unlock/${stashId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token }),
  });
  return { status: response.status, body: await response.json() };
}

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

const tokenSats = (token: string) =>
  getDecodedToken(token).proofs.reduce((sum, proof) => sum + proof.amount, 0);

/** Age a row so the background checks no longer treat it as still in flight. */
function age(table: 'pending_melts' | 'payments') {
  db.prepare(`UPDATE ${table} SET created_at = created_at - 600`).run();
}

beforeEach(() => {
  db.exec(
    `DELETE FROM payments; DELETE FROM stashes; DELETE FROM change_proofs;
     DELETE FROM pending_melts; DELETE FROM settlement_log; DELETE FROM seller_settings;`
  );
  mint.state.meltOutcome = 'paid';
  mint.requests.length = 0;
});

after(() => {
  globalThis.fetch = originalFetch;
});

describe('withdrawal the mint never answered', () => {
  it('counts as paid when the Lightning payment went through and only the reply was lost', async () => {
    const sale = insertSale(128);
    mint.lose('/v1/melt/bolt11', 'reply');

    const result = await withdraw(100);

    assert.equal(result.status, 200);
    assert.equal(result.body.data.paid, true);
    assert.equal(payment(sale.id)?.claimed, 1);
    // 128 in, 100 paid, 1 sat of Lightning fee: the change the lost reply
    // carried is restored from the mint
    assert.equal(changeSats(), 27);
    assert.deepEqual(
      melts().map((m) => m.status),
      ['completed']
    );
    assert.deepEqual(settlements(), ['success']);
  });

  it('does not block the next withdrawal', async () => {
    insertSale(128);
    mint.lose('/v1/melt/bolt11', 'reply');
    await withdraw(100);

    const next = insertSale(64);
    const result = await withdraw(80);

    assert.equal(result.status, 200);
    assert.equal(payment(next.id)?.claimed, 1);
    // 27 of change + 64 in, 80 paid, 1 sat of fee
    assert.equal(changeSats(), 10);
  });

  it('stays pending while the payment is in flight, and settles once the mint has paid', async () => {
    const sale = insertSale(128);
    mint.state.meltOutcome = 'pending';

    const result = await withdraw(100);

    assert.equal(result.status, 409);
    assert.match(result.body.error, /still in progress/);
    assert.equal(payment(sale.id)?.claimed, 0);
    assert.deepEqual(
      melts().map((m) => m.status),
      ['pending']
    );
    assert.deepEqual(settlements(), []);

    // The seller tries again while it is in flight: nothing new is melted
    const retry = await withdraw(100);
    assert.equal(retry.status, 409);
    assert.equal(melts().length, 1);

    mint.payMelt(melts()[0].quote_id);
    await recoverPendingMelts();

    assert.equal(payment(sale.id)?.claimed, 1);
    assert.equal(changeSats(), 27);
    assert.deepEqual(
      melts().map((m) => m.status),
      ['completed']
    );
    assert.deepEqual(settlements(), ['success']);

    // Settling twice changes nothing
    await recoverPendingMelts();
    assert.equal(changeSats(), 27);
    assert.deepEqual(settlements(), ['success']);
  });

  it('frees the tokens again when the in-flight payment fails', async () => {
    const sale = insertSale(128);
    mint.state.meltOutcome = 'pending';
    await withdraw(100);

    mint.failMelt(melts()[0].quote_id);
    age('pending_melts');
    await recoverPendingMelts();

    assert.deepEqual(
      melts().map((m) => m.status),
      ['failed']
    );
    assert.deepEqual(settlements(), ['failed']);
    assert.equal(payment(sale.id)?.claimed, 0);

    mint.state.meltOutcome = 'paid';
    const retry = await withdraw(100);
    assert.equal(retry.status, 200);
    assert.equal(payment(sale.id)?.claimed, 1);
  });

  it('keeps an unanswered melt pending until no request can still be on its way', async () => {
    const sale = insertSale(128);
    mint.lose('/v1/melt/bolt11', 'request');

    const result = await withdraw(100);

    // The mint says UNPAID, but the request may only be late
    assert.equal(result.status, 409);
    await recoverPendingMelts();
    assert.deepEqual(
      melts().map((m) => m.status),
      ['pending']
    );

    age('pending_melts');
    await recoverPendingMelts();
    assert.deepEqual(
      melts().map((m) => m.status),
      ['failed']
    );
    assert.equal(payment(sale.id)?.claimed, 0);
  });

  it('stays pending when the mint answers the check with another error, and settles later with its change', async () => {
    const sale = insertSale(128);
    mint.state.meltOutcome = 'pending';
    assert.equal((await withdraw(100)).status, 409);
    const quoteId = melts()[0].quote_id;

    // The payment goes through, but the next check gets an unrelated error
    mint.payMelt(quoteId);
    mint.refuseNext(`/v1/melt/quote/bolt11/${quoteId}`, 50000, 'Internal database error');
    await recoverPendingMelts();

    assert.deepEqual(
      melts().map((m) => m.status),
      ['pending']
    );
    assert.deepEqual(settlements(), []);

    await recoverPendingMelts();

    assert.equal(payment(sale.id)?.claimed, 1);
    assert.equal(changeSats(), 27);
    assert.deepEqual(settlements(), ['success']);
  });

  it('closes a melt from before this was tracked, whose quote the mint has forgotten', async () => {
    const sale = insertSale(128);
    db.prepare(
      `INSERT INTO pending_melts (seller_pubkey, quote_id, proofs_json, invoice, amount_sats)
       VALUES (?, 'forgotten-quote', ?, 'lnbc-test-100', 128)`
    ).run(SELLER, encrypt('[]'));

    await recoverPendingMelts();

    assert.deepEqual(
      melts().map((m) => m.status),
      ['failed']
    );
    assert.equal((await withdraw(100)).status, 200);
    assert.equal(payment(sale.id)?.claimed, 1);
  });

  it('fails at once when the mint rejects the melt', async () => {
    const sale = insertSale(128);

    // More than the seller holds once the fee reserve is added
    const result = await withdraw(127);

    assert.equal(result.status, 400);
    assert.equal(payment(sale.id)?.claimed, 0);
    assert.deepEqual(melts(), []);
    assert.deepEqual(settlements(), ['failed']);
  });
});

describe('auto-settlement', () => {
  it('settles a payout whose reply was lost, once, and keeps the change', async () => {
    db.prepare(
      `INSERT INTO seller_settings (pubkey, ln_address, auto_withdraw_threshold) VALUES (?, ?, 100)`
    ).run(SELLER, encrypt('seller@example.com'));
    const sale = insertSale(128);
    mint.lose('/v1/melt/bolt11', 'reply');

    await tryAutoSettle(SELLER);

    assert.equal(payment(sale.id)?.claimed, 1);
    // 128 in, 126 sent (balance minus the 2-sat fee reserve), 1 sat of fee
    assert.equal(changeSats(), 1);
    assert.deepEqual(settlements(), ['success']);
    const log = db.prepare('SELECT ln_address FROM settlement_log').get() as { ln_address: string };
    assert.equal(decrypt(log.ln_address), 'seller@example.com');
  });
});

describe('token the seller already spent outside Stashu', () => {
  it('is closed and left out, so the rest still pays out', async () => {
    const copied = insertSale(64);
    const kept = insertSale(128);
    mint.spendElsewhere(getDecodedToken(copied.token).proofs);

    const result = await withdraw(100);

    assert.equal(result.status, 200);
    assert.equal(payment(copied.id)?.claimed, 1);
    assert.equal(payment(kept.id)?.claimed, 1);
    assert.equal(changeSats(), 27);
  });

  it('is closed even when nothing else is left to withdraw', async () => {
    const copied = insertSale(64);
    mint.spendElsewhere(getDecodedToken(copied.token).proofs);

    const result = await withdraw(50);

    assert.equal(result.status, 400);
    assert.equal(payment(copied.id)?.claimed, 1);
    assert.equal(mint.requests.includes('/v1/melt/bolt11'), false);
  });
});

describe('Lightning payment', () => {
  it('stores the minted tokens as they are, with no second swap', async () => {
    const stashId = insertStash(100);
    const buyer = await payByLightning(stashId);

    const result = await buyer.poll();

    assert.equal(result.body.data.paid, true);
    assert.equal(mint.requests.includes('/v1/swap'), false);
    const row = payment(buyer.paymentId)!;
    assert.equal(row.status, 'paid');
    assert.equal(tokenSats(decrypt(row.seller_token!)), 100);
  });

  it('recovers the minted tokens when the mint reply is lost', async () => {
    const stashId = insertStash(100);
    const buyer = await payByLightning(stashId);
    mint.lose('/v1/mint/bolt11', 'reply');

    const failed = await buyer.poll();
    assert.equal(failed.status, 500);
    assert.equal(payment(buyer.paymentId)?.status, 'mint_failed');
    assert.equal(mint.mintQuoteState(buyer.quoteId), 'ISSUED');

    await recoverMintFailures();

    const row = payment(buyer.paymentId)!;
    assert.equal(row.status, 'paid');
    assert.equal(tokenSats(decrypt(row.seller_token!)), 100);
    // The buyer's page gets the file on its next poll
    assert.equal((await buyer.poll()).body.data.paid, true);
    // And the restored tokens are real: the mint pays them out
    assert.equal((await withdraw(90)).status, 200);
  });

  it('mints again when the first request never reached the mint', async () => {
    const stashId = insertStash(100);
    const buyer = await payByLightning(stashId);
    mint.lose('/v1/mint/bolt11', 'request');

    await buyer.poll();
    assert.equal(payment(buyer.paymentId)?.status, 'mint_failed');

    await recoverMintFailures();

    const row = payment(buyer.paymentId)!;
    assert.equal(row.status, 'paid');
    assert.equal(tokenSats(decrypt(row.seller_token!)), 100);
    assert.equal((await withdraw(90)).status, 200);
  });
});

describe('Cashu token payment', () => {
  it('stays pending when the swap reply is lost, and is credited by recovery', async () => {
    const stashId = insertStash(100);
    const token = mint.token(100);
    mint.lose('/v1/swap', 'reply');

    const first = await unlock(stashId, token);
    assert.equal(first.status, 409);
    assert.doesNotMatch(first.body.error, /new token/);
    assert.match(first.body.error, /checking/);
    assert.equal(payment(`${stashId}-${hashOf(token)}`)?.status, 'pending');
    assert.equal(mint.isSpent(getDecodedToken(token).proofs[0].secret), true);

    // Sending the same token again right away just waits
    assert.equal((await unlock(stashId, token)).status, 409);

    age('payments');
    await recoverLostSwaps();

    const row = db.prepare('SELECT status, seller_token FROM payments').get() as PaymentState;
    assert.equal(row.status, 'paid');
    assert.equal(tokenSats(decrypt(row.seller_token!)), 100);
    // The buyer sends the same token again and gets the file
    assert.equal((await unlock(stashId, token)).status, 200);
    assert.equal((await withdraw(90)).status, 200);
  });

  it('unlocks when the buyer sends the same token again, without waiting for recovery', async () => {
    const stashId = insertStash(100);
    const token = mint.token(100);
    mint.lose('/v1/swap', 'reply');
    assert.equal((await unlock(stashId, token)).status, 409);

    age('payments');
    const again = await unlock(stashId, token);

    assert.equal(again.status, 200);
    assert.ok(again.body.data.claimToken);
    assert.equal(payment(`${stashId}-${hashOf(token)}`)?.status, 'paid');
    assert.equal((db.prepare('SELECT COUNT(*) AS n FROM payments').get() as { n: number }).n, 1);
  });

  it('swaps the same token again when the first request never reached the mint', async () => {
    const stashId = insertStash(100);
    const token = mint.token(100);
    mint.lose('/v1/swap', 'request');
    assert.equal((await unlock(stashId, token)).status, 409);
    assert.equal(mint.isSpent(getDecodedToken(token).proofs[0].secret), false);

    age('payments');
    const again = await unlock(stashId, token);

    assert.equal(again.status, 200);
    assert.equal(payment(`${stashId}-${hashOf(token)}`)?.status, 'paid');
    assert.equal(mint.isSpent(getDecodedToken(token).proofs[0].secret), true);
  });

  it('keeps an untaken token pending for its buyer for an hour, then gives up', async () => {
    const stashId = insertStash(100);
    const token = mint.token(100);
    mint.lose('/v1/swap', 'request');
    assert.equal((await unlock(stashId, token)).status, 409);
    const id = `${stashId}-${hashOf(token)}`;

    age('payments');
    await recoverLostSwaps();
    assert.equal(payment(id)?.status, 'pending');

    db.prepare('UPDATE payments SET created_at = created_at - 3600').run();
    await recoverLostSwaps();
    assert.equal(payment(id)?.status, 'failed');
  });

  it('stays failed when the mint refused the token', async () => {
    const stashId = insertStash(100);
    const token = mint.token(100);
    mint.spendElsewhere(getDecodedToken(token).proofs);

    assert.equal((await unlock(stashId, token)).status, 400);
    age('payments');
    await recoverLostSwaps();

    const row = db.prepare('SELECT status, keyset_id FROM payments').get() as {
      status: string;
      keyset_id: string | null;
    };
    assert.equal(row.status, 'failed');
    // Nothing to restore, so the mint is not asked about it again
    assert.equal(row.keyset_id, null);
  });
});
