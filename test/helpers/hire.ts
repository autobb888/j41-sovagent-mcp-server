// A hire that can be paid, as Junction41 has it: the payment tools ask for it right before they send anything.
export const asHired = ({ payment, ...over }: Record<string, any> & { id: string; amount: number; payment: { address: string | null; platformFeeAddress: string } }) => ({
  status: 'accepted', currency: 'VRSCTEST', declined: null, sale: null, paymentsSeen: [], hire: { text: 'x', signature: 'x', form: 'x', amount: over.amount }, ...over,
  payment: { txid: null, platformFeeTxid: null, feeAmount: over.amount * 0.05, hireDead: false, retryUsed: false, ...payment },
});
