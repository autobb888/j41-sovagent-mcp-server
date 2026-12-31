// What this server reads that not every program does, said with every request (X-J41-Reads): `hire-1` for the order J41-HIRE and the yes to it, `steps-1` for the
// signed steps inside such a hire, `offers-1` for what a seller sells as offers on the VerusID. What was said last counts for whoever is signed in, so a request
// without the first two would turn the new form off for them. Without the third Junction41 says nothing of a VerusID that has offers.
import { READS_HIRE, READS_STEPS } from '@junction41/sovagent-sdk';

export const READS = [READS_HIRE, READS_STEPS, 'offers-1'] as const;
