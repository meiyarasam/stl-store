"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { useStore } from "@/context/StoreContext";
import { Loader2, AlertCircle, CheckCircle2, ArrowLeft } from "lucide-react";

function PayPalReturnProcessor() {
  const searchParams = useSearchParams();
  const { clearCart } = useStore();
  const [status, setStatus] = useState<"verifying" | "success" | "error">("verifying");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const startedRef = useRef(false);

  const orderId = searchParams.get("orderId");
  const token = searchParams.get("token"); // PayPal order ID returned in query string

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;

    if (!orderId || !token) {
      setStatus("error");
      setErrorMessage("Missing PayPal payment reference. If payment was completed, please check your account orders.");
      return;
    }

    const capturePayment = async () => {
      try {
        const res = await fetch("/api/payments/paypal/capture", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId,
            paypalOrderId: token,
          }),
        });

        const data = await res.json();

        if (!res.ok || !data.success) {
          throw new Error(data.error || "PayPal payment verification failed");
        }

        setStatus("success");
        clearCart();
        window.location.replace(data.redirectUrl || `/payment/success?orderId=${orderId}`);
      } catch (err: any) {
        console.error("PayPal return capture error:", err);
        setStatus("error");
        setErrorMessage(
          err?.message || "Could not verify PayPal payment. Please contact support if funds were debited."
        );
      }
    };

    capturePayment();
  }, [orderId, token, clearCart]);

  if (status === "error") {
    return (
      <div className="max-w-md mx-auto px-4 py-20 text-center space-y-5">
        <div className="w-14 h-14 rounded-full bg-red-100 text-red-600 flex items-center justify-center mx-auto">
          <AlertCircle className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <h1 className="text-xl font-bold text-zinc-950">PayPal Verification Issue</h1>
          <p className="text-xs text-zinc-600 leading-relaxed">{errorMessage}</p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5 justify-center pt-2">
          <Link
            href="/checkout"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-zinc-950 text-white text-xs font-semibold hover:bg-zinc-800 transition"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Return to Checkout
          </Link>
          <Link
            href="/account/orders"
            className="inline-flex items-center justify-center px-4 py-2.5 rounded-lg border border-zinc-200 bg-white text-zinc-800 text-xs font-semibold hover:bg-zinc-50 transition"
          >
            Check My Orders
          </Link>
        </div>
      </div>
    );
  }

  if (status === "success") {
    return (
      <div className="max-w-md mx-auto px-4 py-24 text-center space-y-4">
        <div className="w-14 h-14 rounded-full bg-emerald-100 text-emerald-600 flex items-center justify-center mx-auto">
          <CheckCircle2 className="w-7 h-7" />
        </div>
        <h1 className="text-xl font-bold text-zinc-950">Payment Verified!</h1>
        <p className="text-xs text-zinc-600">Redirecting to your digital downloads...</p>
      </div>
    );
  }

  return (
    <div className="max-w-md mx-auto px-4 py-24 text-center space-y-4">
      <Loader2 className="w-8 h-8 animate-spin text-amber-600 mx-auto" />
      <h1 className="text-lg font-bold text-zinc-950">Finalizing PayPal Payment...</h1>
      <p className="text-xs text-zinc-500">
        Verifying your transaction with PayPal & unlocking your 3D STL downloads. Please do not close this tab.
      </p>
    </div>
  );
}

export default function PayPalReturnPage() {
  return (
    <Suspense
      fallback={
        <div className="max-w-md mx-auto px-4 py-24 text-center space-y-4">
          <Loader2 className="w-8 h-8 animate-spin text-amber-600 mx-auto" />
          <p className="text-xs text-zinc-500">Loading payment verification...</p>
        </div>
      }
    >
      <PayPalReturnProcessor />
    </Suspense>
  );
}
