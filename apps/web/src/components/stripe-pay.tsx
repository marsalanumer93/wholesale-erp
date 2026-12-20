'use client';
import { useState } from 'react';
import { loadStripe } from '@stripe/stripe-js/pure';
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js';
import { Button } from '@/components/ui';

const PK = process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY;
const stripePromise = PK ? loadStripe(PK) : null;
export const stripeConfigured = !!stripePromise;

/** Stripe Payment Element for an existing PaymentIntent. The webhook records the payment; the return page only reports status. */
export function StripePay({ clientSecret, returnPath, children }: { clientSecret: string; returnPath: string; children?: React.ReactNode }) {
  if (!stripePromise) return <p className="text-sm text-red-700">Online payments are not configured.</p>;
  return (
    <Elements stripe={stripePromise} options={{ clientSecret, appearance: { theme: 'stripe', variables: { colorPrimary: '#257de0' } } }}>
      <PayForm returnPath={returnPath} />
      {children}
    </Elements>
  );
}

function PayForm({ returnPath }: { returnPath: string }) {
  const stripe = useStripe();
  const elements = useElements();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!stripe || !elements) return;
    setBusy(true); setErr(null);
    const { error } = await stripe.confirmPayment({ elements, confirmParams: { return_url: `${window.location.origin}${returnPath}` } });
    if (error) setErr(error.message ?? 'Payment failed');
    setBusy(false);
  };
  return (
    <>
      <PaymentElement />
      {err && <p className="mt-3 text-sm text-red-700">{err}</p>}
      <Button className="mt-4 w-full justify-center" loading={busy} disabled={!stripe} onClick={submit}>Pay now</Button>
    </>
  );
}
