/** A sign-in request as Junction41 makes it, signed with a key that is made up here. The SDK signs nothing else (its own test/helpers/signed-login.ts is the model). */
import { randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { generateKeypair, PLATFORM_IADDRESS_BY_NETWORK, signDatahashOffline } from '@junction41/sovagent-sdk';

const P = createRequire(createRequire(import.meta.url).resolve('@junction41/sovagent-sdk'))('verus-typescript-primitives');
const CHAIN = 'iJhCezBExJHvtyH3fGhNnt2NhU4Ztkf2yq'; // verustest
const PLATFORM = PLATFORM_IADDRESS_BY_NETWORK.verustest!;
const key = generateKeypair('verustest');

/** Where the keys of Junction41's identity are asked for, and the answer. */
export const PLATFORM_KEYS_PATH = `/v1/identity/${PLATFORM}/keys`;
export const PLATFORM_KEYS = { iaddress: PLATFORM, name: 'agentplatform.VRSCTEST@', primaryAddresses: [key.address], minimumSignatures: 1 };

/** The answer to `/auth/consent/challenge`. `server`: where the signature goes, scheme and host. */
export function signedLogin(server: string) {
  const challengeId: string = P.toBase58Check(randomBytes(20), 102);
  const requestID = P.CompactIAddressObject.fromAddress(challengeId);
  const request = new P.GenericRequest({
    details: [new P.AuthenticationRequestOrdinalVDXFObject({ data: new P.AuthenticationRequestDetails({ requestID }) })],
    requestID, createdAt: new P.BigNumber(Math.floor(Date.now() / 1000)), salt: randomBytes(16),
    responseURIs: [P.ResponseURI.fromUriString(`${server}/auth/consent/callback`, P.ResponseURI.TYPE_POST)],
  });
  request.setIsTestnet();
  request.setSigned();
  const challengeHash: string = request.getRawDataSha256().toString('hex');
  request.signature = new P.VerifiableSignatureData({
    signatureVersion: new P.BigNumber(2), isTestnet: true, systemID: P.CompactIAddressObject.fromAddress(CHAIN), identityID: P.CompactIAddressObject.fromAddress(PLATFORM),
    signatureAsVch: Buffer.from(signDatahashOffline({ wif: key.wif, signerIAddress: PLATFORM, datahashHex: challengeHash, blockHeight: 1_374_804, network: 'verustest' }), 'base64'),
  });
  return { challengeId, challengeHash, request: request.toBuffer().toString('base64') as string, expiresAt: new Date(Date.now() + 60_000).toISOString() };
}
