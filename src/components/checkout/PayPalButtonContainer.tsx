"use client";

import React, { useRef, useState, useCallback, useEffect } from "react";
import {
  PayPalProvider,
  PayPalOneTimePaymentButton,
  usePayPal,
  INSTANCE_LOADING_STATE,
} from "@paypal/react-paypal-js/sdk-v6";
import { ShieldCheck, AlertCircle, Loader2, RefreshCw } from "lucide-react";

const PAYPAL_COMPONENTS: ["paypal-payments"] = ["paypal-payments"];
const SUPPORTED_PAYPAL_CURRENCIES = ["USD", "EUR", "GBP", "CAD", "AUD", "JPY"];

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

interface InnerCheckoutProps {
  handleCreateOrder: () => Promise<{ orderId: string }>;
  handleApprove: (data: { orderId: string }) => Promise<void>;
  handleCancel: () => void;
  handleError: (err: any) => void;
  isProcessing: boolean;
  onRetry: () => void;
  onSdkStatusChange: (hasError: boolean) => void;
  currency: string;
}

/**
 * Resets PayPal v6 SDK's poisoned pixel-proxy singleton promise and removes any stale
 * messaging-pixel iframe so a subsequent createInstance() can genuinely re-establish
 * the postMessage handshake without reloading the page or re-registering custom elements.
 */
function resetFailedPayPalPixelState(): boolean {
  if (typeof window === "undefined") return false;

  // Remove stale hidden pixel iframe(s) left by a failed or timed-out initialization
  document.querySelectorAll("#paypal-messaging-pixel").forEach((el) => el.remove());

  const sdkGlobal = (window as any).__paypal_sdk__;
  const pixelDep = sdkGlobal?.v6?.dependencies?.["@paypalcorp/web-sdk-pixel"];

  if (typeof pixelDep?.setSetupApiProxyPromise === "function") {
    pixelDep.setSetupApiProxyPromise(undefined);
    return true;
  }

  return false;
}

/**
 * Inner component residing within PayPalProvider context.
 * Directly observes SDK instance lifecycle via usePayPal hook.
 */
function PayPalCheckoutInner({
  handleCreateOrder,
  handleApprove,
  handleCancel,
  handleError,
  isProcessing,
  onRetry,
  onSdkStatusChange,
  currency,
}: InnerCheckoutProps) {
  const { loadingStatus, error: sdkError, isHydrated } = usePayPal();

  const isPending = loadingStatus === INSTANCE_LOADING_STATE.PENDING || !isHydrated;
  const isRejected = loadingStatus === INSTANCE_LOADING_STATE.REJECTED || sdkError !== null;

  useEffect(() => {
    onSdkStatusChange(isRejected);
  }, [isRejected, onSdkStatusChange]);

  if (isPending) {
    return (
      <div className="w-full flex items-center justify-center p-3.5 rounded-xl border border-dashed border-zinc-200 bg-zinc-50/80 text-zinc-600 text-xs min-h-[46px] animate-pulse">
        <div className="flex items-center gap-2">
          <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
          <span>Connecting to PayPal Secure Checkout ({currency})...</span>
        </div>
      </div>
    );
  }

  if (isRejected) {
    const rawMsg =
      sdkError?.message ||
      "Failed to initialize PayPal component. Please check your network and retry.";
    const isPixelHandshakeFailure =
      rawMsg.includes("pixelReady") || rawMsg.includes("postMessage");

    return (
      <div className="w-full p-3.5 rounded-xl border border-red-200 bg-red-50 text-red-700 text-xs space-y-2.5">
        <div className="flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
          <div className="flex-1 space-y-1">
            <p className="font-semibold text-red-900">PayPal Checkout Unavailable</p>
            <p className="text-[11px] text-red-700 leading-relaxed font-mono">{rawMsg}</p>
            {isPixelHandshakeFailure && (
              <p className="text-[11px] text-red-700/90 leading-relaxed">
                PayPal&apos;s security frame could not complete its handshake. If this persists after retrying, please temporarily disable ad/privacy blockers for paypal.com or allow third-party frames in your browser.
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={onRetry}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-medium text-[11px] transition shadow-xs cursor-pointer"
        >
          <RefreshCw className="w-3 h-3" />
          <span>Retry Connection</span>
        </button>
      </div>
    );
  }

  return (
    <div className="w-full min-h-[46px] relative">
      <PayPalOneTimePaymentButton
        type="pay"
        disabled={isProcessing}
        createOrder={handleCreateOrder}
        onApprove={handleApprove}
        onCancel={handleCancel}
        onError={handleError}
      />
      {isProcessing && (
        <div className="absolute inset-0 bg-white/80 backdrop-blur-[1px] flex items-center justify-center rounded-lg gap-2 text-xs font-medium text-zinc-800 z-10">
          <Loader2 className="w-4 h-4 animate-spin text-amber-600" />
          <span>Processing payment...</span>
        </div>
      )}
    </div>
  );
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
  const [retryKey, setRetryKey] = useState(0);
  const orderIdRef = useRef<string | null>(null);
  const hasSdkErrorRef = useRef<boolean>(false);

  // Keep latest checkout props in a ref so PayPal session callbacks remain referentially stable
  // and never cause PayPalProvider or PayPalOneTimePaymentButton to re-create SDK sessions on input changes.
  const latestPropsRef = useRef({
    fullName,
    email,
    phone,
    selectedCountry,
    currency,
    cart,
    clearCart,
    setErrorMessage,
    setIsVerifyingPayment,
  });
  latestPropsRef.current = {
    fullName,
    email,
    phone,
    selectedCountry,
    currency,
    cart,
    clearCart,
    setErrorMessage,
    setIsVerifyingPayment,
  };

  const clientId = (process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID || "").trim();

  // Normalize environment: PayPal JS SDK v6 strictly expects "production" or "sandbox"
  const rawEnv = (process.env.NEXT_PUBLIC_PAYPAL_ENVIRONMENT || "").toLowerCase().trim();
  const isProduction = rawEnv === "production" || rawEnv === "live";
  const environment: "production" | "sandbox" = isProduction ? "production" : "sandbox";

  const handleSdkStatusChange = useCallback((hasError: boolean) => {
    hasSdkErrorRef.current = hasError;
  }, []);

  // Clean up poisoned pixel state if unmounted while in an error state
  useEffect(() => {
    return () => {
      if (hasSdkErrorRef.current) {
        resetFailedPayPalPixelState();
      }
    };
  }, []);

  const handleRetry = useCallback(() => {
    latestPropsRef.current.setErrorMessage(null);
    setIsProcessing(false);

    const hasWindowPaypal = typeof window !== "undefined" && Boolean((window as any).paypal);
    if (hasWindowPaypal) {
      const resetSucceeded = resetFailedPayPalPixelState();
      if (!resetSucceeded && typeof window !== "undefined") {
        // Fallback only if PayPal core is already poisoned and does not expose proxy reset
        window.location.reload();
        return;
      }
    }

    setRetryKey((prev) => prev + 1);
  }, []);

  const handleCreateOrder = useCallback(async (): Promise<{ orderId: string }> => {
    const {
      fullName: name,
      email: mail,
      phone: tel,
      selectedCountry: countryCode,
      currency: activeCurrency,
      cart: items,
      setErrorMessage: setErr,
    } = latestPropsRef.current;

    setErr(null);

    const trimmedName = name.trim();
    const trimmedEmail = mail.trim();

    if (!trimmedName || !trimmedEmail) {
      const err = "Please enter your name and email address before proceeding with PayPal.";
      setErr(err);
      throw new Error(err);
    }

    if (items.length === 0) {
      const err = "Your cart is empty.";
      setErr(err);
      throw new Error(err);
    }

    setIsProcessing(true);

    try {
      const res = await fetch("/api/payments/paypal/create", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName: trimmedName,
          customerEmail: trimmedEmail,
          customerPhone: tel?.trim() || undefined,
          customerCountry: countryCode,
          currency: activeCurrency,
          items: items.map((i) => ({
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
      setErr(err.message || "Failed to initiate PayPal checkout.");
      setIsProcessing(false);
      throw err;
    }
  }, []);

  const handleApprove = useCallback(async (data: { orderId: string }) => {
    const {
      clearCart: onClearCart,
      setErrorMessage: setErr,
      setIsVerifyingPayment: setVerifying,
    } = latestPropsRef.current;

    setVerifying(true);
    setIsProcessing(true);
    setErr(null);

    const targetOrderId = orderIdRef.current || internalOrderId;

    if (!targetOrderId) {
      setErr("Order reference was lost. Please check your account or contact support.");
      setVerifying(false);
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

      onClearCart();
      window.location.replace(captureData.redirectUrl);
    } catch (err: any) {
      console.error("PayPal capture error:", err);
      setErr(err.message || "Payment verification failed. Please try again or contact support.");
      setVerifying(false);
      setIsProcessing(false);
    }
  }, [internalOrderId]);

  const handleCancel = useCallback(() => {
    setIsProcessing(false);
  }, []);

  const handleError = useCallback((err: any) => {
    console.error("PayPal component error:", err);
    if (err?.message && !err.message.includes("closed")) {
      latestPropsRef.current.setErrorMessage(err.message);
    }
    setIsProcessing(false);
  }, []);

  if (!clientId) {
    return (
      <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
        <span>PayPal is temporarily unavailable. Missing NEXT_PUBLIC_PAYPAL_CLIENT_ID configuration.</span>
      </div>
    );
  }

  // Validate currency support for PayPal
  const isSupportedCurrency = SUPPORTED_PAYPAL_CURRENCIES.includes(currency.toUpperCase());
  if (!isSupportedCurrency) {
    return (
      <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>Currency {currency} is not supported by PayPal. Please select a supported international currency.</span>
      </div>
    );
  }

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
          Pay securely using your PayPal balance, linked bank account, or debit/credit card. Downloads are unlocked immediately upon approval.
        </p>

        {/* PayPal SDK v6 Provider & Smart Button:
            Key intentionally excludes currency so switching between international currencies
            never unmounts PayPalProvider or creates duplicate SDK instances. */}
        <div className="pt-1 w-full min-h-[50px] relative">
          <PayPalProvider
            key={`paypal-${clientId}-${environment}-${retryKey}`}
            clientId={clientId}
            environment={environment}
            components={PAYPAL_COMPONENTS}
            pageType="checkout"
          >
            <PayPalCheckoutInner
              handleCreateOrder={handleCreateOrder}
              handleApprove={handleApprove}
              handleCancel={handleCancel}
              handleError={handleError}
              isProcessing={isProcessing}
              onRetry={handleRetry}
              onSdkStatusChange={handleSdkStatusChange}
              currency={currency}
            />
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
