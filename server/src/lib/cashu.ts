import {
  Mint,
  MintOperationError,
  Wallet,
  getDecodedToken,
  getEncodedTokenV4,
  setGlobalRequestOptions,
} from '@cashu/cashu-ts';
import type { CounterSource, OperationCounters, Proof } from '@cashu/cashu-ts';
import { randomBytes } from 'crypto';
import db, { insertChangeProof, markChangeProofsConsumed } from '../db/index.js';
import { decrypt, encrypt } from './encryption.js';

// Cashu Mint URL — configurable via env for production
const MINT_URL = process.env.MINT_URL || 'https://mint.minibits.cash/Bitcoin';
const configuredTimeout = Number(process.env.CASHU_REQUEST_TIMEOUT_MS);
const CASHU_REQUEST_TIMEOUT_MS =
  Number.isInteger(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 10_000;

setGlobalRequestOptions({ requestTimeout: CASHU_REQUEST_TIMEOUT_MS });

let wallet: Wallet | null = null;
let walletLoading: Promise<Wallet> | null = null;
// A short id that stays unmappable after a fresh load is a bad token, not a
// rotation. This bounds how often the public token endpoints can evict the
// process wallet, since decoding runs before any idempotency record exists.
let lastKeysetReloadAt = 0;
const KEYSET_RELOAD_COOLDOWN_MS = 60_000;

/**
 * The seed every new ecash secret is derived from. With it, outputs the mint
 * signed can be restored (NUT-09) when its reply never arrived. Made once and
 * kept encrypted in the database, next to the tokens it protects.
 */
function loadSeed(): Uint8Array {
  const row = db.prepare('SELECT seed FROM wallet_seed WHERE id = 1').get() as
    | { seed: string }
    | undefined;
  if (row) return Buffer.from(decrypt(row.seed), 'hex');
  const seed = randomBytes(64);
  db.prepare('INSERT INTO wallet_seed (id, seed) VALUES (1, ?)').run(encrypt(seed.toString('hex')));
  return seed;
}

// Per-keyset counters for deterministic outputs, saved so a counter is never
// used twice across restarts. They start at 1: cashu-ts reads an explicit
// counter of 0 as "pick one for me".
const counterSource: CounterSource = {
  async reserve(keysetId, n) {
    const row = db.prepare('SELECT next FROM keyset_counters WHERE keyset_id = ?').get(keysetId) as
      | { next: number }
      | undefined;
    const start = row?.next ?? 1;
    if (n > 0) {
      db.prepare(
        `INSERT INTO keyset_counters (keyset_id, next) VALUES (?, ?)
         ON CONFLICT(keyset_id) DO UPDATE SET next = excluded.next`
      ).run(keysetId, start + n);
    }
    return { start, count: n };
  },
  async advanceToAtLeast(keysetId, minNext) {
    db.prepare(
      `INSERT INTO keyset_counters (keyset_id, next) VALUES (?, ?)
       ON CONFLICT(keyset_id) DO UPDATE SET next = MAX(next, excluded.next)`
    ).run(keysetId, minNext);
  },
};

/** The outputs one operation asked the mint to sign. */
interface SavedCounters {
  keyset_id: string | null;
  counter_start: number | null;
  counter_count: number | null;
}

/**
 * Record which outputs an operation is about to send, before the mint sees
 * them. cashu-ts reserves counters, and calls this, before the request.
 */
function saveCounters(table: 'payments' | 'pending_melts', id: string | number) {
  return (counters: OperationCounters) => {
    db.prepare(
      `UPDATE ${table} SET keyset_id = ?, counter_start = ?, counter_count = ? WHERE id = ?`
    ).run(counters.keysetId, counters.start, counters.count, id);
  };
}

/** Ask the mint for whatever it signed out of an operation's saved outputs. */
async function restoreProofs(saved: SavedCounters): Promise<Proof[]> {
  if (!saved.keyset_id || !saved.counter_start || !saved.counter_count) return [];
  const w = await getWallet();
  const { proofs } = await w.restore(saved.counter_start, saved.counter_count, {
    keysetId: saved.keyset_id,
  });
  return proofs;
}

async function getWallet(): Promise<Wallet> {
  if (wallet) return wallet;

  if (!walletLoading) {
    walletLoading = (async () => {
      const mint = new Mint(MINT_URL);
      const loadingWallet = new Wallet(mint, { bip39seed: loadSeed(), counterSource });
      // Cache only a fully initialized wallet so transient mint failures can recover.
      await loadingWallet.loadMint();
      wallet = loadingWallet;
      return loadingWallet;
    })().finally(() => {
      walletLoading = null;
    });
  }

  return walletLoading;
}

// Only a genuinely unmappable short id can be fixed by reloading keysets. An
// ambiguous id or an unknown version byte is a permanent property of the token
// (cashu-ts message text, pinned) — reloading those would just burn mint calls.
export function isStaleKeysetError(error: unknown): boolean {
  return error instanceof Error && /map short keyset id/i.test(error.message);
}

/**
 * The buyer's payment was received but the mint already issued the ecash for
 * this quote to a caller that lost it. Retrying can never succeed.
 */
export function isQuoteAlreadyIssued(error: unknown): boolean {
  const code = (error as { code?: number }).code;
  return code === 20002 || (error instanceof Error && /already issued/i.test(error.message));
}

/**
 * Discard a stale wallet and load a fresh one, but at most once per cooldown so
 * a stream of unmappable tokens cannot evict the process wallet on every
 * request. Returns the stale wallet unchanged when a reload is not warranted.
 */
async function refreshWallet(stale: Wallet): Promise<Wallet> {
  // Another caller already replaced the wallet we used — take theirs.
  if (wallet && wallet !== stale) return wallet;
  // A reload is already in flight — join it instead of starting a second.
  if (walletLoading) return walletLoading;
  if (Date.now() - lastKeysetReloadAt < KEYSET_RELOAD_COOLDOWN_MS) return stale;
  lastKeysetReloadAt = Date.now();
  wallet = null;
  return getWallet();
}

/**
 * Decode a token with wallet keyset context so short keyset ids resolve. On a
 * genuinely-unmappable id the mint is reloaded once (cooldown-bounded) so a
 * keyset rotation cannot strand a long-running process. Decoding is read-only,
 * which is what makes the retry safe.
 */
async function decodeTokenSafe(tokenString: string): Promise<{ proofs: Proof[]; mint: string }> {
  const w = await getWallet();
  try {
    return w.decodeToken(tokenString);
  } catch (error) {
    if (!isStaleKeysetError(error)) throw error;
    const fresh = await refreshWallet(w);
    if (fresh === w) throw error; // no reload happened (cooldown or already-fresh)
    return fresh.decodeToken(tokenString);
  }
}

export interface SwapResult {
  success: boolean;
  sellerToken?: string;
  error?: string;
  /** The swap went out but no answer came back, so the mint may have done it. */
  uncertain?: boolean;
}

export interface MeltQuoteResult {
  success: boolean;
  quote?: string;
  feeSats?: number;
  amountSats?: number;
  error?: string;
}

export interface MeltResult {
  success: boolean;
  // The mint has not said whether the invoice was paid. The melt stays in
  // pending_melts and reconcileMelt settles it once the mint knows.
  pending?: boolean;
  preimage?: string;
  feeSats?: number;
  error?: string;
}

/** What a withdrawal spends: each token with the row it belongs to. */
export interface MeltInputs {
  payments: Array<{ id: string; token: string }>;
  changeProofs: Array<{ id: number; token: string }>;
}

export interface PendingMeltRow extends SavedCounters {
  id: number;
  seller_pubkey: string;
  quote_id: string;
  amount_sats: number;
  fee_sats: number | null;
  payment_ids: string | null;
  change_proof_ids: string | null;
  source: 'manual_withdraw' | 'auto_settle' | null;
  destination: string | null; // encrypted
  created_at: number;
}

export const MELT_IN_PROGRESS = 'A withdrawal is still in progress. Check back in a few minutes.';

/**
 * Extract proofs from a decoded token
 */
function getProofsFromToken(decoded: { proofs: Proof[]; mint: string }): Proof[] {
  return decoded.proofs || [];
}

/**
 * Verify a Cashu token has sufficient value and swap it for a new token
 * @param tokenString The Cashu token string from the buyer
 * @param expectedSats The expected amount in satoshis
 * @param paymentId The payment row that records which outputs the swap asked
 *   for, so restoreSwap can fetch them if the mint's reply is lost
 * @returns SwapResult with the new token for the seller
 */
export async function verifyAndSwapToken(
  tokenString: string,
  expectedSats: number,
  paymentId: string
): Promise<SwapResult> {
  let sent = false;
  try {
    // Decode with wallet keyset context so short keyset ids resolve; reloads
    // the mint once if the cached wallet predates a keyset rotation
    const proofs = getProofsFromToken(await decodeTokenSafe(tokenString));
    const w = await getWallet();
    const totalValue = proofs.reduce((sum, proof) => sum + proof.amount, 0);

    // Exact-amount check with the same wallet snapshot receive() uses for its
    // fee deduction, so unlike the route-level valuation guard it cannot race
    // a wallet reload. Throws on unknown keysets, which receive() rejects anyway.
    const receivable = totalValue - w.getFeesForProofs(proofs);
    if (receivable !== expectedSats) {
      console.error(
        `Token verification failed: would credit ${receivable} sats, expected ${expectedSats}`
      );
      return {
        success: false,
        error: 'Token value does not match the price',
      };
    }

    const save = saveCounters('payments', paymentId);
    const newProofs = await w.receive(tokenString, {
      onCountersReserved: (counters) => {
        save(counters);
        sent = true;
      },
    });

    // Encode the new proofs as a token for the seller (v4 format)
    const sellerToken = getEncodedTokenV4({
      mint: MINT_URL,
      proofs: newProofs,
    });

    return {
      success: true,
      sellerToken,
    };
  } catch (error) {
    console.error('Cashu swap error:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Token swap failed',
      // A refusal is final; no answer at all says nothing about the swap.
      uncertain: sent && !(error instanceof MintOperationError),
    };
  }
}

export interface TokenValuation {
  valueSats: number;
  receivableSats: number;
}

/**
 * Face value of a token and its post-fee receivable value (NUT-02 input fees).
 * Returns null for undecodable tokens. Advisory only: on wallet or keyset
 * failures it falls back to face value. verifyAndSwapToken re-enforces the
 * exact amount at swap time, so a stale answer here can only blunt the error
 * message, never mis-credit.
 */
export async function getTokenValuation(tokenString: string): Promise<TokenValuation | null> {
  let w: Wallet | null = null;
  try {
    w = await getWallet();
  } catch {
    w = null;
  }

  let proofs: Proof[];
  try {
    // Wallet decode maps short keyset ids; raw decode is the offline fallback
    proofs = getProofsFromToken(
      w ? await decodeTokenSafe(tokenString) : getDecodedToken(tokenString)
    );
    // The decode may have refreshed the wallet; fee math must use the same one
    w = w ? await getWallet() : w;
  } catch {
    return null;
  }

  const valueSats = proofs.reduce((sum, proof) => sum + proof.amount, 0);
  if (w) {
    try {
      return { valueSats, receivableSats: valueSats - w.getFeesForProofs(proofs) };
    } catch {
      // Unknown keyset, the swap will surface it
    }
  }
  return { valueSats, receivableSats: valueSats };
}

/**
 * Get a melt quote for a Lightning invoice
 * Returns the fee estimate without executing the payment
 */
export async function getMeltQuote(invoice: string): Promise<MeltQuoteResult> {
  try {
    const w = await getWallet();
    const quote = await w.createMeltQuote(invoice);

    return {
      success: true,
      quote: quote.quote,
      feeSats: quote.fee_reserve,
      amountSats: quote.amount,
    };
  } catch (error) {
    console.error('Melt quote error:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to get melt quote',
    };
  }
}

/**
 * What a swap's saved outputs are worth at the mint: the seller token if the
 * mint signed them, null if it never did. Throws when the mint can't be asked.
 */
export async function restoreSwap(saved: SavedCounters): Promise<string | null> {
  const proofs = await restoreProofs(saved);
  return proofs.length > 0 ? getEncodedTokenV4({ mint: MINT_URL, proofs }) : null;
}

/**
 * Close a melt the mint paid: its inputs are spent, so in one transaction mark
 * them claimed, keep the change and log the payout. Does nothing if the melt
 * was already closed.
 */
const settleMelt = db.transaction((id: number, change: Proof[]) => {
  const row = db
    .prepare(`SELECT * FROM pending_melts WHERE id = ? AND status = 'pending'`)
    .get(id) as PendingMeltRow | undefined;
  if (!row) return;

  db.prepare(`UPDATE pending_melts SET status = 'completed' WHERE id = ?`).run(id);
  const markClaimed = db.prepare(`UPDATE payments SET claimed = 1 WHERE id = ?`);
  for (const paymentId of JSON.parse(row.payment_ids ?? '[]') as string[]) {
    markClaimed.run(paymentId);
  }
  markChangeProofsConsumed(JSON.parse(row.change_proof_ids ?? '[]') as number[]);

  const changeSats = change.reduce((sum, p) => sum + p.amount, 0);
  if (changeSats > 0) {
    insertChangeProof(
      row.seller_pubkey,
      encrypt(getEncodedTokenV4({ mint: MINT_URL, proofs: change })),
      changeSats,
      row.source ?? 'manual_withdraw'
    );
  }

  const feeSats = row.fee_sats ?? 0;
  db.prepare(
    `INSERT INTO settlement_log (seller_pubkey, status, amount_sats, fee_sats, net_sats, ln_address)
     VALUES (?, 'success', ?, ?, ?, ?)`
  ).run(row.seller_pubkey, row.amount_sats, feeSats, row.amount_sats - feeSats, row.destination);
});

function logFailedMelt(
  sellerPubkey: string,
  amountSats: number | null,
  error: string,
  encryptedDestination: string | null
) {
  db.prepare(
    `INSERT INTO settlement_log (seller_pubkey, status, amount_sats, error, ln_address)
     VALUES (?, 'failed', ?, ?, ?)`
  ).run(sellerPubkey, amountSats, error, encryptedDestination);
}

/** Close a melt the mint did not pay. Its inputs stay unclaimed. */
const failMelt = db.transaction((id: number, error: string) => {
  const failed = db
    .prepare(`UPDATE pending_melts SET status = 'failed' WHERE id = ? AND status = 'pending'`)
    .run(id);
  if (failed.changes === 0) return;
  const row = db.prepare(`SELECT * FROM pending_melts WHERE id = ?`).get(id) as PendingMeltRow;
  logFailedMelt(row.seller_pubkey, row.amount_sats, error, row.destination);
});

// Mints share no error code for a quote they don't know, only the words: cdk
// answers 50000 "Unknown quote", Nutshell 0 "quote not found".
const isUnknownQuote = (error: unknown): error is MintOperationError =>
  error instanceof MintOperationError &&
  /unknown quote|quote (\S+ )?not found/i.test(error.message);

// A melt request that got no answer may still be on its way to the mint, so an
// UNPAID quote only counts as a failed payout once the melt is this old.
const MELT_UNANSWERED_SECONDS = 120;

/**
 * Ask the mint what became of a pending melt and close it if the mint knows.
 *   PAID    - settle it, restoring the change the lost reply carried
 *   UNPAID  - fail it once no request can still be in flight
 *   PENDING - leave it for the next check
 *   unknown - fail it; the mint has forgotten the quote
 * Throws when the mint can't be reached or answers with any other error; the
 * melt stays pending and is asked about again.
 */
export async function reconcileMelt(
  row: PendingMeltRow
): Promise<{ state: 'completed' | 'failed' | 'pending'; preimage?: string }> {
  const w = await getWallet();
  let quote;
  try {
    quote = await w.checkMeltQuoteBolt11(row.quote_id);
  } catch (error) {
    if (!isUnknownQuote(error)) throw error;
    // The mint no longer knows the quote, so it will never report on it.
    // Closing the melt is safe either way: if its inputs were in fact spent,
    // the next withdrawal finds them spent and closes their rows.
    failMelt(row.id, error.message);
    return { state: 'failed' };
  }

  if (quote.state === 'PAID') {
    settleMelt(row.id, await restoreProofs(row));
    return { state: 'completed', preimage: quote.payment_preimage || '' };
  }
  if (
    quote.state === 'UNPAID' &&
    row.created_at < Math.floor(Date.now() / 1000) - MELT_UNANSWERED_SECONDS
  ) {
    failMelt(row.id, 'Lightning payment failed');
    return { state: 'failed' };
  }
  return { state: 'pending' };
}

/**
 * Melt a seller's tokens to pay a Lightning invoice, and book the result.
 *
 * Proofs already spent at the mint (the seller redeemed a copied token in
 * their own wallet) are dropped first and their rows closed, so one spent
 * token can't fail every withdrawal. The melt is written to `pending_melts`
 * before the mint sees it. If the mint pays, the inputs are marked claimed and
 * the change is kept in the same transaction. If the mint never answers, the
 * melt stays pending and is settled later by reconcileMelt, and the seller
 * can't start another one until it is. Every payout that succeeds or fails
 * is written to settlement_log here; callers only report the result.
 *
 * @param inputs The seller's unclaimed payment tokens and change tokens
 * @param invoice BOLT11 Lightning invoice to pay
 * @param sellerPubkey Seller's pubkey
 * @param source Which payout flow this is, recorded with any change
 * @param destination Where the payout goes, for the settlement log
 */
export async function meltWithRecovery(
  inputs: MeltInputs,
  invoice: string,
  sellerPubkey: string,
  source: 'manual_withdraw' | 'auto_settle',
  destination: string
): Promise<MeltResult> {
  let meltId: number | bigint | undefined;
  let totalValue: number | null = null;
  // A melt that fails before it is written to pending_melts
  const fail = (error: string): MeltResult => {
    logFailedMelt(sellerPubkey, totalValue, error, encrypt(destination));
    return { success: false, error };
  };
  try {
    // Extract proofs from stored tokens with keyset context, so short keyset
    // ids resolve even when the tokens were minted under a rotated keyset
    const payments: Array<{ id: string; proofs: Proof[] }> = [];
    for (const { id, token } of inputs.payments) {
      payments.push({ id, proofs: getProofsFromToken(await decodeTokenSafe(token)) });
    }
    const changeProofs: Array<{ id: number; proofs: Proof[] }> = [];
    for (const { id, token } of inputs.changeProofs) {
      changeProofs.push({ id, proofs: getProofsFromToken(await decodeTokenSafe(token)) });
    }
    const w = await getWallet();

    const held = [...payments, ...changeProofs].flatMap((entry) => entry.proofs);
    const states = await w.checkProofsStates(held);
    const stateOf = new Map(held.map((proof, i) => [proof.secret, states[i].state]));
    if (states.some((s) => s.state === 'PENDING')) {
      return { success: false, pending: true, error: MELT_IN_PROGRESS };
    }

    // A token spent outside Stashu is gone: close its row and leave it out
    const unspent = (proofs: Proof[]) => proofs.filter((p) => stateOf.get(p.secret) !== 'SPENT');
    const livePayments = payments
      .map((p) => ({ id: p.id, proofs: unspent(p.proofs) }))
      .filter((p) => p.proofs.length > 0);
    const liveChange = changeProofs
      .map((c) => ({ id: c.id, proofs: unspent(c.proofs) }))
      .filter((c) => c.proofs.length > 0);
    const spentPayments = payments.filter((p) => !livePayments.some((live) => live.id === p.id));
    const spentChange = changeProofs.filter((c) => !liveChange.some((live) => live.id === c.id));
    if (spentPayments.length > 0 || spentChange.length > 0) {
      db.transaction(() => {
        const markClaimed = db.prepare(`UPDATE payments SET claimed = 1 WHERE id = ?`);
        for (const p of spentPayments) markClaimed.run(p.id);
        markChangeProofsConsumed(spentChange.map((c) => c.id));
      })();
      console.log(
        `Closed ${spentPayments.length + spentChange.length} token(s) already spent at the mint ` +
          `for ${sellerPubkey.substring(0, 8)}...`
      );
    }

    const allProofs = [...livePayments, ...liveChange].flatMap((entry) => entry.proofs);
    if (allProofs.length === 0) {
      return fail('No unclaimed earnings to withdraw');
    }
    totalValue = allProofs.reduce((sum: number, p) => sum + p.amount, 0);

    // Get melt quote
    const quote = await w.createMeltQuote(invoice);
    const needed = quote.amount + quote.fee_reserve;

    if (totalValue < needed) {
      console.error(`Melt failed: insufficient balance (${totalValue} < ${needed})`);
      return fail('Insufficient balance for withdrawal (including fees)');
    }

    // Persist the melt intent BEFORE executing, with the rows it spends, so it
    // can be settled whenever the mint's answer arrives. One at a time per
    // seller: a second melt would reuse proofs the first has in flight.
    // Proofs are bearer secrets — encrypt at rest
    meltId = db.transaction(() => {
      const inFlight = db
        .prepare(`SELECT 1 FROM pending_melts WHERE seller_pubkey = ? AND status = 'pending'`)
        .get(sellerPubkey);
      if (inFlight) return undefined;
      return db
        .prepare(
          `INSERT INTO pending_melts
             (seller_pubkey, quote_id, proofs_json, invoice, amount_sats, status,
              payment_ids, change_proof_ids, source, fee_sats, destination)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`
        )
        .run(
          sellerPubkey,
          quote.quote,
          encrypt(JSON.stringify(allProofs)),
          invoice,
          totalValue,
          JSON.stringify(livePayments.map((p) => p.id)),
          JSON.stringify(liveChange.map((c) => c.id)),
          source,
          quote.fee_reserve,
          encrypt(destination)
        ).lastInsertRowid;
    })();
    if (meltId === undefined) {
      return { success: false, pending: true, error: MELT_IN_PROGRESS };
    }

    // Execute melt (pay the invoice)
    const result = await w.meltProofsBolt11(quote, allProofs, {
      onCountersReserved: saveCounters('pending_melts', Number(meltId)),
    });

    if (result.quote.state === 'PAID') {
      settleMelt(Number(meltId), result.change ?? []);
      return {
        success: true,
        preimage: result.quote.payment_preimage || '',
        feeSats: quote.fee_reserve,
      };
    }
    if (result.quote.state === 'PENDING') {
      return { success: false, pending: true, error: MELT_IN_PROGRESS };
    }
    failMelt(Number(meltId), 'Lightning payment failed');
    return { success: false, error: 'Lightning payment failed' };
  } catch (error) {
    console.error('Melt error:', error);
    const message = error instanceof Error ? error.message : 'Lightning withdrawal failed';
    if (meltId === undefined) return fail(message);

    // The mint saw the melt, or may have. A rejection is final; no answer at
    // all (a timeout, a dropped connection) says nothing about the payment.
    if (error instanceof MintOperationError) {
      failMelt(Number(meltId), message);
      return { success: false, error: message };
    }
    return awaitMelt(Number(meltId));
  }
}

/**
 * A Lightning payout often outlasts one request timeout. Keep asking the mint
 * about an unanswered melt for three more timeouts before leaving it to the
 * background check.
 */
async function awaitMelt(meltId: number): Promise<MeltResult> {
  const deadline = Date.now() + 3 * CASHU_REQUEST_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, CASHU_REQUEST_TIMEOUT_MS / 5));
    const row = db
      .prepare(`SELECT * FROM pending_melts WHERE id = ?`)
      .get(meltId) as PendingMeltRow;
    try {
      const outcome = await reconcileMelt(row);
      if (outcome.state === 'completed') {
        return { success: true, preimage: outcome.preimage, feeSats: row.fee_sats ?? 0 };
      }
    } catch (error) {
      console.error('Melt check error:', error);
    }
  }
  return { success: false, pending: true, error: MELT_IN_PROGRESS };
}

/**
 * Create a Lightning invoice for a buyer to pay via the Cashu mint
 * @param amountSats Amount in satoshis
 * @returns Lightning invoice string and quote ID for polling
 */
export async function createPaymentInvoice(
  amountSats: number
): Promise<{ invoice: string; quoteId: string; expiresAt: number }> {
  const w = await getWallet();
  const quote = await w.createMintQuote(amountSats);
  return {
    invoice: quote.request,
    quoteId: quote.quote,
    expiresAt: quote.expiry,
  };
}

/**
 * Check if a mint quote has been paid
 * @param quoteId The quote ID from createPaymentInvoice
 * @returns Whether the invoice has been paid
 */
export async function checkPaymentStatus(
  quoteId: string
): Promise<{ paid: boolean; issued: boolean }> {
  const w = await getWallet();
  const quote = await w.checkMintQuote(quoteId);
  return {
    paid: quote.state === 'PAID' || quote.state === 'ISSUED',
    issued: quote.state === 'ISSUED',
  };
}

/**
 * Check a mint quote's state and when its invoice stops being payable — used by
 * recovery to tell a paid quote nobody collected from an abandoned one.
 * `state` is NUT-23's UNPAID, PAID or ISSUED; `expiresAt` is null when the mint
 * gives no expiry.
 */
export async function checkMintQuoteStatus(
  quoteId: string
): Promise<{ state: string; expiresAt: number | null }> {
  const w = await getWallet();
  const quote = await w.checkMintQuoteBolt11(quoteId);
  // Typed as a number, but cashu-ts passes through a mint's null
  return { state: quote.state, expiresAt: quote.expiry ?? null };
}

/**
 * Mint new Cashu tokens after a Lightning invoice has been paid.
 *
 * The outputs are deterministic and recorded on the payment row before the
 * mint sees them. If an earlier attempt for this payment was signed but its
 * reply was lost, those same proofs are restored instead of lost; a retry
 * always asks for the same outputs, so no attempt can strand a second set.
 *
 * @param amountSats Amount that was paid
 * @param quoteId The quote ID from createPaymentInvoice
 * @param paymentId The payment row this mint belongs to
 * @returns Encoded Cashu token
 */
export async function mintAfterPayment(
  amountSats: number,
  quoteId: string,
  paymentId: string
): Promise<string> {
  const w = await getWallet();
  const saved = db
    .prepare('SELECT keyset_id, counter_start, counter_count FROM payments WHERE id = ?')
    .get(paymentId) as SavedCounters | undefined;

  let proofs: Proof[];
  if (saved?.keyset_id && saved.counter_start) {
    proofs = await restoreProofs(saved);
    if (proofs.length === 0) {
      try {
        proofs = await w.mintProofsBolt11(
          amountSats,
          quoteId,
          { keysetId: saved.keyset_id },
          { type: 'deterministic', counter: saved.counter_start }
        );
      } catch (error) {
        // The earlier attempt may have been signed between the restore and
        // this retry
        if (!isQuoteAlreadyIssued(error)) throw error;
        proofs = await restoreProofs(saved);
        if (proofs.length === 0) throw error;
      }
    }
  } else {
    proofs = await w.mintProofsBolt11(amountSats, quoteId, {
      onCountersReserved: saveCounters('payments', paymentId),
    });
  }

  return getEncodedTokenV4({
    mint: MINT_URL,
    proofs,
  });
}
