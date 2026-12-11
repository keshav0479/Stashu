import { useState, useCallback } from 'react';
import { getStashInfo, unlockStash, claimStash } from './api';
import { decryptFile, fromBase64 } from './crypto';
import { fetchFromBlossomWithFallback } from './blossom';
import { verifySealedStashPackageBundle, verifyUnlockedStashFile } from './verifiedPreview';
import {
  decryptSealedStashPackage,
  isSealedStashSecretKey,
  MAX_SEALED_PACKAGE_OVERHEAD,
  STASH_BLOB_FORMAT,
} from './stashPackage';
import type { StashProofSecret, StashPublicInfo } from '../../../shared/types';

export type UnlockStatus =
  | 'loading'
  | 'claiming'
  | 'ready'
  | 'unlocking'
  | 'decrypting'
  | 'done'
  | 'expired'
  | 'error';

export interface UnlockState {
  status: UnlockStatus;
  stash: StashPublicInfo | null;
  error: string | null;
  downloadUrl: string | null;
  fileName: string | null;
  blobSha256: string | null;
  claimExpiresAt: number | null;
}

/** A Cashu token the mint may already have taken, kept until the server knows. */
export const pendingTokenKey = (stashId: string) => `stashu-pending-token-${stashId}`;
const PENDING_RETRY_MS = 10_000;

// Hash-keyed so the pre-payment download survives remounts and can never be
// served for a different blob. Single entry keeps at most one package in memory.
let cachedSealedPackage: { sha256: string; blob: Uint8Array } | null = null;

export function useUnlock(stashId: string) {
  const [state, setState] = useState<UnlockState>({
    status: 'loading',
    stash: null,
    error: null,
    downloadUrl: null,
    fileName: null,
    blobSha256: null,
    claimExpiresAt: null,
  });

  const decryptAndFinish = useCallback(
    async (data: {
      secretKey: string;
      blobUrl: string;
      blobSha256?: string;
      fileName?: string;
      previewSecret?: StashProofSecret;
      claimExpiresAt?: number;
    }) => {
      setState((s) => ({ ...s, status: 'decrypting', error: null }));

      const sealedBlob =
        (data.blobSha256 && cachedSealedPackage?.sha256 === data.blobSha256
          ? cachedSealedPackage.blob
          : null) ??
        (await fetchFromBlossomWithFallback(
          data.blobUrl,
          data.blobSha256,
          state.stash ? state.stash.fileSize + MAX_SEALED_PACKAGE_OVERHEAD : undefined
        ));
      const plaintext = isSealedStashSecretKey(data.secretKey)
        ? decryptSealedStashPackage(sealedBlob, data.secretKey, data.blobSha256)
        : await decryptLegacyFile(sealedBlob, data.secretKey);
      if (
        state.stash?.previewProof &&
        !verifyUnlockedStashFile(state.stash, plaintext, data.previewSecret)
      ) {
        throw new Error('Unlocked file did not match its preview proof');
      }

      const blob = new Blob([plaintext]);
      const downloadUrl = URL.createObjectURL(blob);
      const fileName = data.fileName || state.stash?.title || 'download';

      setState((s) => ({
        ...s,
        status: 'done',
        downloadUrl,
        fileName,
        blobSha256: data.blobSha256 ?? null,
        claimExpiresAt: data.claimExpiresAt ?? null,
      }));
    },
    [state.stash]
  );

  const loadStash = useCallback(async () => {
    try {
      setState((s) => ({
        ...s,
        status: 'loading',
        error: null,
        downloadUrl: null,
        fileName: null,
        blobSha256: null,
      }));
      const stash = await getStashInfo(stashId);
      cachedSealedPackage = null;
      if (stash.blobFormat === STASH_BLOB_FORMAT && stash.generatedPreview?.kind === 'text-peek') {
        if (!stash.sealedBlobUrl || !stash.blobSha256) {
          throw new Error(
            'We couldn’t check this file, so paying is off. Ask the seller for a new link.'
          );
        }
        const sealedPackage = await fetchFromBlossomWithFallback(
          stash.sealedBlobUrl,
          stash.blobSha256,
          stash.fileSize + MAX_SEALED_PACKAGE_OVERHEAD
        );
        if (!verifySealedStashPackageBundle(stash, sealedPackage)) {
          throw new Error(
            'We couldn’t check this file, so paying is off. Ask the seller for a new link.'
          );
        }
        cachedSealedPackage = { sha256: stash.blobSha256, blob: sealedPackage };
      }
      // If a claim token exists, go straight to 'claiming' to avoid flashing payment UI
      const hasClaimToken = !!localStorage.getItem(`stashu-claim-${stashId}`);
      setState((s) => ({ ...s, status: hasClaimToken ? 'claiming' : 'ready', stash }));
    } catch (error) {
      setState((s) => ({
        ...s,
        status: 'error',
        error: error instanceof Error ? error.message : 'Failed to load stash',
      }));
    }
  }, [stashId]);

  const tryClaimToken = useCallback(async (): Promise<boolean> => {
    const claimToken = localStorage.getItem(`stashu-claim-${stashId}`);
    if (!claimToken) return false;

    try {
      setState((s) => ({ ...s, status: 'claiming', error: null }));
      const result = await claimStash(stashId, claimToken);
      await decryptAndFinish(result);
      return true;
    } catch (error) {
      const status = (error as Error & { status?: number }).status;
      if (status === 410) {
        // Re-download window ended — keep the token so the expired screen
        // survives a page refresh (loadStash will re-enter 'claiming' → 'expired').
        setState((s) => ({ ...s, status: 'expired', error: null }));
        return false;
      }
      if (status === 404) {
        // Token is unknown/invalid — drop it and fall back to the pay form
        localStorage.removeItem(`stashu-claim-${stashId}`);
      }
      // For transient errors (network, 500), keep the token for next attempt
      setState((s) => ({
        ...s,
        status: 'ready',
        error: error instanceof Error ? error.message : 'Could not restore previous payment',
      }));
      return false;
    }
  }, [stashId, decryptAndFinish]);

  const payAgain = useCallback(() => {
    localStorage.removeItem(`stashu-claim-${stashId}`);
    setState((s) => ({ ...s, status: 'ready', error: null }));
  }, [stashId]);

  const submitToken = useCallback(
    async (token: string) => {
      if (!token.trim()) {
        setState((s) => ({ ...s, error: 'Please enter a Cashu token' }));
        return;
      }

      try {
        setState((s) => ({ ...s, status: 'unlocking', error: null }));
        let unlockResult;
        for (;;) {
          try {
            unlockResult = await unlockStash(stashId, token);
            break;
          } catch (error) {
            if ((error as { status?: number }).status !== 409) throw error;
            // The mint may already have this token. Keep it and send the same one
            // again, so the buyer is never asked for a second token meanwhile.
            localStorage.setItem(pendingTokenKey(stashId), token);
            setState((s) => ({ ...s, error: (error as Error).message }));
            await new Promise((resolve) => setTimeout(resolve, PENDING_RETRY_MS));
          }
        }
        localStorage.removeItem(pendingTokenKey(stashId));

        // Store claim token for re-download
        if (unlockResult.claimToken) {
          localStorage.setItem(`stashu-claim-${stashId}`, unlockResult.claimToken);
        }

        await decryptAndFinish(unlockResult);
      } catch (error) {
        localStorage.removeItem(pendingTokenKey(stashId));
        setState((s) => ({
          ...s,
          status: 'ready',
          error: error instanceof Error ? error.message : 'Unlock failed',
        }));
      }
    },
    [stashId, decryptAndFinish]
  );

  const download = useCallback(() => {
    if (state.downloadUrl && state.fileName) {
      const a = document.createElement('a');
      a.href = state.downloadUrl;
      a.download = state.fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    }
  }, [state.downloadUrl, state.fileName]);

  /**
   * Handle unlock from Lightning payment (bypasses token submission).
   * Receives secretKey + blobUrl directly from the server polling response.
   */
  const submitLightningResult = useCallback(
    async (data: {
      secretKey: string;
      blobUrl: string;
      blobSha256?: string;
      fileName?: string;
      claimToken?: string;
      claimExpiresAt?: number;
      previewSecret?: StashProofSecret;
    }) => {
      try {
        // Store claim token for re-download
        if (data.claimToken) {
          localStorage.setItem(`stashu-claim-${stashId}`, data.claimToken);
        }

        await decryptAndFinish(data);
      } catch (error) {
        setState((s) => ({
          ...s,
          status: 'ready',
          error: error instanceof Error ? error.message : 'Decryption failed',
        }));
      }
    },
    [stashId, decryptAndFinish]
  );

  const reset = useCallback(() => {
    if (state.downloadUrl) {
      URL.revokeObjectURL(state.downloadUrl);
    }
    cachedSealedPackage = null;
    setState({
      status: 'loading',
      stash: null,
      error: null,
      downloadUrl: null,
      fileName: null,
      blobSha256: null,
      claimExpiresAt: null,
    });
  }, [state.downloadUrl]);

  return {
    ...state,
    loadStash,
    tryClaimToken,
    submitToken,
    submitLightningResult,
    download,
    payAgain,
    reset,
  };
}

async function decryptLegacyFile(ciphertext: Uint8Array, secretKey: string): Promise<ArrayBuffer> {
  const [nonceB64, keyB64] = secretKey.split(':');
  if (!nonceB64 || !keyB64) {
    throw new Error('Invalid secret key format');
  }

  return decryptFile(ciphertext, fromBase64(keyB64), fromBase64(nonceB64));
}
