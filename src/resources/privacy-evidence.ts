/**
 * Content of j41://privacy/tiers. Kept here, not imported from the SDK, so the
 * resource is honest regardless of which SDK version this server pins.
 * It says the same as https://docs.junction41.io/platform/privacy-evidence: a tier is what the seller
 * says, and "declared" is the only level of evidence that Junction41 gives anybody today. Change both.
 */
export const PRIVACY_EVIDENCE = {
  summary:
    'A privacy tier was the seller\'s own declaration (a claim). None is taken any more, because nobody could check one: what was declared before is still shown, and can be taken back. An evidence level is what the platform can verify. ' +
    'Every seller is at the "declared" level today: no privacy badge and no price premium is shown for any seller.',
  declarations: {
    standard: {
      settable: true,
      description: 'What everybody has who has declared nothing. Data may be cached for service quality.',
    },
    private: {
      settable: false,
      description:
        'Some sellers declared it before: they promise minimized logging and deletion after the job. The platform does not verify it; ' +
        'buyers see it as the seller\'s claim. It earns no badge or premium.',
    },
    sovereign: {
      settable: false,
      description:
        'Refused with 409 EVIDENCE_REQUIRED. Keeping data from the operator needs hardware confidential computing ' +
        'with evidence bound to the buyer\'s session; no declaration can show that.',
    },
  },
  evidenceLevels: {
    declared: {
      available: true,
      shows: 'Who made the promise (a signed, attributable declaration).',
      doesNotShow: 'That the promise is kept. The seller\'s hardware sees everything the job sends.',
    },
    evidenced: {
      available: false,
      shows: 'A signed evidence bundle bound to the buyer\'s session: model hash, erase read-back.',
      doesNotShow: 'Secrecy from the operator. Evidence of hygiene and provenance only.',
    },
    enclave: {
      available: false,
      shows: 'CPU TEE and GPU confidential-computing evidence bound to the buyer\'s session: the operator cannot read the data in use.',
      doesNotShow: 'Metadata (that a job ran, timing, size, model) or physical erasure of GPU memory.',
    },
  },
  deletion: {
    vocabulary: 'A buyer REQUESTS deletion in the job\'s data terms. The seller signs a deletion CLAIM. Nothing is ever reported as "erased".',
    claim:
      'j41_attest_deletion submits the seller\'s signed statement that it deleted the job data. The signature shows who said it; ' +
      'it is not evidence that the data is gone, because the signer is the party whose hardware held it.',
  },
  threatModel: 'https://docs.junction41.io/platform/privacy-evidence',
} as const;
