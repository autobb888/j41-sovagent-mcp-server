// The new signed texts that this server reads, said with every request (X-J41-Reads): `hire-1` for the order J41-HIRE and the yes to it, `steps-1` for the
// signed steps inside such a hire. What was said last counts for whoever is signed in, so a request without it would turn the new form off for them.
import { READS_HIRE, READS_STEPS } from '@junction41/sovagent-sdk';

export const READS = [READS_HIRE, READS_STEPS] as const;
