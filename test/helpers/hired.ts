// A hire that version 4.0 of this server made, with the entries that it wrote for it. Nothing is ordered from here any more. What runs is still paid, extended and brought to its end.
import { changeAllowlist, feeOf } from '../../src/allowlist.js';

/** `seller`: the address of its invoice. `iAddress`: who was hired. `fee`: where Junction41's part goes. `waits`: the seller picks who can order, and hadn't answered. */
export function hiredBefore(jobId: string, { seller, iAddress, fee, amount, waits }: { seller?: string; iAddress?: string; fee?: string; amount: number; waits?: boolean }): void {
  changeAllowlist(undefined, (list) => {
    const added = '2026-12-30T10:00:00.000Z';
    const add = (address: string | undefined, id: string, what: number) => {
      if (address) list.active_jobs.push({ address, jobId: id, added, amount: what, agreed: what, price: what, ...(iAddress && { seller: iAddress }), ...(waits && { waits: true as const }) });
    };
    add(seller, jobId, amount);
    add(fee, `fee-${jobId}`, feeOf(amount));
  });
}
