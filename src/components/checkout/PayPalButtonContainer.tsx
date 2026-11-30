"use client";

import React, { useRef, useState } from "react";
import { PayPalProvider, PayPalOneTimePaymentButton } from "@paypal/react-paypal-js/sdk-v6";
import { ShieldCheck, AlertCircle } from "lucide-react";

interface PayPalButtonContainerProps {
  fullName: string;
  email: string;
  phone?: string;
  selectedCountry: string;
  currency: string;
  cart: { product: any; quantity: number }[];
  cartTotal: number;
  formatAmount: (amount: number) => string;
  clearCart: () => void;
  setErrorMessage: (msg: string | null) => void;
  setIsVerifyingPayment: (val: boolean) => void;
}

export function PayPalButtonContainer({
  fullName,
  email,
  phone,
  selectedCountry,
  currency,
  cart,
  cartTotal,
  formatAmount,
  clearCart,
  setErrorMessage,
  setIsVerifyingPayment,
}: PayPalButtonContainerProps) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [internalOrderId, setInternalOrderId] = useState<string | null>(null);
  const orderIdRef = useRef<string | null>(null);

  const clientId = process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID || "";
  const environment = (process.env.NEXT_PUBLIC_PAYPAL_ENVIRONMENT || "sandbox").toLowerCase() === "production"
    ? "production"
    : "sandbox";

  if (!clientId) {
    return (
      <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
        <span>PayPal is temporarily unavailable. Missing NEXT_PUBLIC_PAYPAL_CLIENT_ID configuration.</span>
      </div>
    );
  }

  // Validate currency support for PayPal
  const isSupportedCurrency = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY"].includes(currency.toUpperCase());
  if (!isSupportedCurrency) {
    return (
      <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>Currency {currency} is not supported by PayPal. Please select a supported international currency.</span>
      </div>
    );
  }

  const handleCreateOrder = async (): Promise<{ orderId: string }> => {
    setErrorMessage(null);

    if (!fullName.trim() || !email.trim()) {
      const err = "Please enter your name and email address before proceeding with PayPal.";
      setErrorMessage(err);
      throw new Error(err);
    }

    if (cart.length === 0) {
      const err = "Your cart is empty.";
      setErrorMessage(err);
      throw new Error(err);
    }

    setIsProcessing(true);

    try {
      const res = await fetch("/api/payments/paypal/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: fullName.trim(),
          customerEmail: email.trim(),
          customerPhone: phone?.trim() || undefined,
          customerCountry: selectedCountry,
          currency,
          items: cart.map((i) => ({
            productId: i.product.id,
            quantity: i.quantity,
          })),
        }),
      });

      const data = await res.json();

      if (!res.ok || !data.success || !data.paypalOrderId) {
        throw new Error(data.error || "Failed to create PayPal order");
      }

      setInternalOrderId(data.orderId);
      orderIdRef.current = data.orderId;

      return {
        orderId: data.paypalOrderId,
      };
    } catch (err: any) {
      console.error("PayPal order creation error:", err);
      setErrorMessage(err.message || "Failed to initiate PayPal checkout.");
      setIsProcessing(false);
      throw err;
    }
  };

  const handleApprove = async (data: { orderId: string }) => {
    setIsVerifyingPayment(true);
    setIsProcessing(true);
    setErrorMessage(null);

    const targetOrderId = orderIdRef.current || internalOrderId;

    if (!targetOrderId) {
      setErrorMessage("Order reference was lost. Please check your account or contact support.");
      setIsVerifyingPayment(false);
      setIsProcessing(false);
      return;
    }

    try {
      const res = await fetch("/api/payments/paypal/capture", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId: targetOrderId,
          paypalOrderId: data.orderId,
        }),
      });

      const captureData = await res.json();

      if (!res.ok || !captureData.success) {
        throw new Error(captureData.error || "PayPal payment verification failed");
      }

      clearCart();
      window.location.replace(captureData.redirectUrl);
    } catch (err: any) {
      console.error("PayPal capture error:", err);
      setErrorMessage(err.message || "Payment verification failed. Please try again or contact support.");
      setIsVerifyingPayment(false);
      setIsProcessing(false);
    }
  };

  const handleCancel = () => {
    setIsProcessing(false);
  };

  const handleError = (err: any) => {
    console.error("PayPal component error:", err);
    if (err?.message && !err.message.includes("closed")) {
      setErrorMessage(err.message);
    }
    setIsProcessing(false);
  };

  return (
    <div className="space-y-3 w-full">
      <div className="p-3.5 sm:p-4 rounded-xl border border-zinc-200 bg-white shadow-xs space-y-3">
        <div className="flex items-center justify-between gap-2 border-b border-zinc-100 pb-2.5">
          <div className="flex items-center gap-2">
            <span className="text-xs font-bold text-zinc-900">
              PayPal Checkout ({currency})
            </span>
            <span className="text-[10px] font-bold bg-amber-100 text-amber-900 px-2 py-0.5 rounded border border-amber-300">
              International
            </span>
          </div>
          <div className="flex items-center gap-1 text-[11px] text-zinc-500 font-mono font-semibold">
            <span>Total:</span>
            <span className="text-zinc-900 font-bold">{formatAmount(cartTotal)}</span>
          </div>
        </div>

        <p className="text-[11px] text-zinc-500 leading-relaxed">
          Pay securely using your PayPal balance, bank account, or debit/credit card. Downloads are unlocked immediately upon approval.
        </p>

        {/* PayPal SDK Button */}
        <div className="pt-1 w-full min-h-[50px] relative">
          <PayPalProvider
            key={`paypal-${currency}-${clientId}`}
            clientId={clientId}
            environment={environment}
            components={["paypal-payments"]}
            pageType="checkout"
          >
            <div className="w-full">
              <PayPalOneTimePaymentButton
                createOrder={handleCreateOrder}
                onApprove={handleApprove}
                onCancel={handleCancel}
                onError={handleError}
              />
            </div>
          </PayPalProvider>
        </div>

        <div className="flex items-center justify-center gap-1.5 pt-1 text-[10px] text-zinc-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>Encrypted 256-bit PayPal Transaction · Buyer Protection</span>
        </div>
      </div>
    </div>
  );
}

export default PayPalButtonContainer;
