/**
 * An in-process Cashu mint for tests. It replaces `fetch`, so the server's
 * wallet code and cashu-ts run for real: outputs are blind-signed with real
 * keys, spent proofs are refused, and signed outputs can be restored (NUT-09).
 *
 * A test can make the mint lose one request or one reply, and decide how the
 * Lightning side of a melt turns out.
 */
import {
  createBlindSignature,
  createNewMintKeys,
  getEncodedTokenV4,
  hashToCurve,
  pointFromHex,
} from '@cashu/cashu-ts';

interface Output {
  amount: number;
  id: string;
  B_: string;
}
interface Signature {
  id: string;
  amount: number;
  C_: string;
}
interface ProofInput {
  amount: number;
  id: string;
  secret: string;
  C: string;
}
interface MintQuote {
  quote: string;
  request: string;
  amount: number;
  unit: 'sat';
  state: 'UNPAID' | 'PAID' | 'ISSUED';
  expiry: number;
}
interface MeltQuote {
  quote: string;
  request: string;
  amount: number;
  unit: 'sat';
  fee_reserve: number;
  state: 'UNPAID' | 'PENDING' | 'PAID';
  expiry: number;
  payment_preimage?: string;
  change?: Signature[];
}

// 'request': the request never reaches the mint. 'reply': the mint does the
// work, then its answer is lost.
type Loss = 'request' | 'reply';

export function createFakeMint(url: string) {
  const pair = createNewMintKeys(11, undefined, { versionByte: 0 });
  const keys = Object.fromEntries(
    Object.entries(pair.pubKeys).map(([amount, key]) => [amount, Buffer.from(key).toString('hex')])
  );

  const mintQuotes = new Map<string, MintQuote>();
  const meltQuotes = new Map<string, MeltQuote>();
  const meltRequests = new Map<string, { inputs: ProofInput[]; outputs: Output[] }>();
  const signed = new Map<string, Signature>(); // by B_
  const spent = new Set<string>(); // by secret
  const pending = new Set<string>(); // by secret
  const losses = new Map<string, Loss>();
  const refusals = new Map<string, { code: number; detail: string }>();
  const requests: string[] = [];
  let serial = 0;

  const state = {
    feeReserve: 2,
    // What the Lightning payment actually cost; the rest comes back as change
    lightningFee: 1,
    // How the next melts turn out: paid at once, or left in flight
    meltOutcome: 'paid' as 'paid' | 'pending',
  };

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  const refuse = (code: number, detail: string) => json({ code, detail }, 400);
  const curveY = (secret: string) => hashToCurve(new TextEncoder().encode(secret));
  const sign = (B_: ReturnType<typeof pointFromHex>, amount: number) =>
    createBlindSignature(B_, pair.privKeys[amount], amount, pair.keysetId).C_.toHex(true);

  function signOutput(output: Output, amount = Number(output.amount)): Signature {
    const signature = { id: pair.keysetId, amount, C_: sign(pointFromHex(output.B_), amount) };
    signed.set(output.B_, signature);
    return signature;
  }

  /** A proof this mint really signed, as if it had been minted earlier. */
  function proof(amount: number): ProofInput {
    const secret = `secret-${++serial}`;
    return { id: pair.keysetId, amount, secret, C: sign(curveY(secret), amount) };
  }

  function invalid(inputs: ProofInput[]): Response | null {
    for (const input of inputs) {
      if (spent.has(input.secret)) return refuse(11001, 'Token already spent');
      if (pending.has(input.secret)) return refuse(11002, 'Proofs are pending');
      if (input.C !== sign(curveY(input.secret), Number(input.amount))) {
        return refuse(10003, 'Proof could not be verified');
      }
    }
    return null;
  }

  function payMelt(quoteId: string) {
    const quote = meltQuotes.get(quoteId)!;
    const { inputs, outputs } = meltRequests.get(quoteId)!;
    const total = inputs.reduce((sum, input) => sum + Number(input.amount), 0);
    const overpaid = total - quote.amount - state.lightningFee;
    const amounts = Object.keys(pair.privKeys)
      .map(Number)
      .filter((amount) => (overpaid & amount) !== 0);
    quote.change = amounts.map((amount, i) => signOutput(outputs[i], amount));
    quote.state = 'PAID';
    quote.payment_preimage = 'cd'.repeat(32);
    for (const input of inputs) {
      pending.delete(input.secret);
      spent.add(input.secret);
    }
  }

  function handle(path: string, body: any): Response {
    if (path === '/v1/keysets') {
      return json({
        keysets: [{ id: pair.keysetId, unit: 'sat', active: true, input_fee_ppk: 0 }],
      });
    }
    if (path.startsWith('/v1/keys')) {
      return json({ keysets: [{ id: pair.keysetId, unit: 'sat', keys }] });
    }
    if (path === '/v1/info') {
      const bolt11 = { methods: [{ method: 'bolt11', unit: 'sat' }], disabled: false };
      return json({
        name: 'fake-mint',
        pubkey: keys['1'],
        version: 'fake/1.0',
        nuts: {
          '4': bolt11,
          '5': bolt11,
          '7': { supported: true },
          '8': { supported: true },
          '9': { supported: true },
        },
      });
    }

    if (path === '/v1/mint/quote/bolt11') {
      const quote: MintQuote = {
        quote: `mint-quote-${++serial}`,
        request: `lnbc-pay-${body.amount}`,
        amount: Number(body.amount),
        unit: 'sat',
        state: 'UNPAID',
        expiry: Math.floor(Date.now() / 1000) + 3600,
      };
      mintQuotes.set(quote.quote, quote);
      return json(quote);
    }
    if (path.startsWith('/v1/mint/quote/bolt11/')) {
      const quote = mintQuotes.get(path.split('/').at(-1)!);
      return quote ? json(quote) : refuse(20007, 'Quote not found');
    }
    if (path === '/v1/mint/bolt11') {
      const quote = mintQuotes.get(body.quote);
      if (!quote) return refuse(20007, 'Quote not found');
      if (quote.state === 'ISSUED') return refuse(20002, 'Tokens have already been issued');
      if (quote.state !== 'PAID') return refuse(20001, 'Quote not paid');
      quote.state = 'ISSUED';
      return json({ signatures: (body.outputs as Output[]).map((output) => signOutput(output)) });
    }

    if (path === '/v1/swap') {
      const problem = invalid(body.inputs);
      if (problem) return problem;
      for (const input of body.inputs as ProofInput[]) spent.add(input.secret);
      return json({ signatures: (body.outputs as Output[]).map((output) => signOutput(output)) });
    }

    if (path === '/v1/melt/quote/bolt11') {
      const quote: MeltQuote = {
        quote: `melt-quote-${++serial}`,
        request: body.request,
        amount: Number(String(body.request).split('-').at(-1)),
        unit: 'sat',
        fee_reserve: state.feeReserve,
        state: 'UNPAID',
        expiry: Math.floor(Date.now() / 1000) + 3600,
      };
      meltQuotes.set(quote.quote, quote);
      return json(quote);
    }
    if (path.startsWith('/v1/melt/quote/bolt11/')) {
      const quote = meltQuotes.get(path.split('/').at(-1)!);
      // What cdk mints (testnut, Minibits) answer for a quote they don't know
      return quote ? json(quote) : refuse(50000, 'Unknown quote');
    }
    if (path === '/v1/melt/bolt11') {
      const quote = meltQuotes.get(body.quote);
      if (!quote) return refuse(20007, 'Quote not found');
      const problem = invalid(body.inputs);
      if (problem) return problem;
      meltRequests.set(quote.quote, { inputs: body.inputs, outputs: body.outputs ?? [] });
      for (const input of body.inputs as ProofInput[]) pending.add(input.secret);
      quote.state = 'PENDING';
      if (state.meltOutcome === 'paid') payMelt(quote.quote);
      return json(quote);
    }

    if (path === '/v1/checkstate') {
      // Tests only look proofs up by secret, so map each Y back to one
      const known = new Map<string, string>();
      for (const secret of [...spent, ...pending]) {
        known.set(curveY(secret).toHex(true), spent.has(secret) ? 'SPENT' : 'PENDING');
      }
      return json({
        states: (body.Ys as string[]).map((Y) => ({
          Y,
          state: known.get(Y) ?? 'UNSPENT',
          witness: null,
        })),
      });
    }
    if (path === '/v1/restore') {
      const outputs = (body.outputs as Output[]).filter((output) => signed.has(output.B_));
      return json({ outputs, signatures: outputs.map((output) => signed.get(output.B_)) });
    }

    throw new Error(`Fake mint: unexpected request ${path}`);
  }

  const fetchMint = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input)).pathname;
    requests.push(path);
    const loss = losses.get(path);
    losses.delete(path);
    if (loss === 'request') throw new TypeError('fetch failed');
    const refusal = refusals.get(path);
    refusals.delete(path);
    if (refusal) return refuse(refusal.code, refusal.detail);
    const response = handle(path, init?.body ? JSON.parse(String(init.body)) : undefined);
    if (loss === 'reply') throw new TypeError('fetch failed');
    return response;
  }) as typeof fetch;

  return {
    fetch: fetchMint,
    state,
    /** Every path requested so far, in order. */
    requests,
    proof,
    /** An encoded token of real proofs worth `amount`, one proof per set bit. */
    token(amount: number): string {
      const amounts = Object.keys(pair.privKeys)
        .map(Number)
        .filter((a) => (amount & a) !== 0);
      return getEncodedTokenV4({ mint: url, proofs: amounts.map(proof) });
    },
    /** Lose the next request to `path`, or the mint's reply to it. */
    lose(path: string, what: Loss) {
      losses.set(path, what);
    },
    /** Answer the next request to `path` with this error instead. */
    refuseNext(path: string, code: number, detail: string) {
      refusals.set(path, { code, detail });
    },
    /** A buyer pays a mint quote's invoice. */
    payMintQuote(quoteId: string) {
      mintQuotes.get(quoteId)!.state = 'PAID';
    },
    mintQuoteState: (quoteId: string) => mintQuotes.get(quoteId)?.state,
    /** The Lightning payment of an in-flight melt goes through. */
    payMelt,
    /** The Lightning payment of an in-flight melt fails; its inputs are freed. */
    failMelt(quoteId: string) {
      meltQuotes.get(quoteId)!.state = 'UNPAID';
      for (const input of meltRequests.get(quoteId)!.inputs) pending.delete(input.secret);
    },
    /** Spend a token outside the server, as a seller's own wallet would. */
    spendElsewhere(proofs: Array<{ secret: string }>) {
      for (const p of proofs) spent.add(p.secret);
    },
    isSpent: (secret: string) => spent.has(secret),
  };
}

export type FakeMint = ReturnType<typeof createFakeMint>;
