"use client";

import React, { useRef, useState, useCallback, useEffect } from "react";
import {
  PayPalProvider,
  PayPalOneTimePaymentButton,
  usePayPal,
  INSTANCE_LOADING_STATE,
} from "@paypal/react-paypal-js/sdk-v6";
import { ShieldCheck, AlertCircle, Loader2, RefreshCw, ExternalLink } from "lucide-react";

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
  handleDirectCheckout: () => Promise<void>;
  handleApprove: (data: { orderId: string }) => Promise<void>;
  handleCancel: () => void;
  handleError: (err: any) => void;
  isProcessing: boolean;
  onRetry: () => void;
  onSdkStatusChange: (hasError: boolean) => void;
  currency: string;
  formattedTotal: string;
}

/**
 * Resets PayPal v6 SDK's poisoned pixel-proxy singleton promise and removes any stale
 * messaging-pixel iframe so a subsequent createInstance() can genuinely re-establish
 * the postMessage handshake without reloading the page or re-registering custom elements.
 */
function resetFailedPayPalPixelState(): boolean {
  if (typeof window === "undefined") return false;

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
 * Directly observes SDK instance lifecycle via usePayPal hook and seamlessly falls back
 * to PayPal's official hosted Orders v2 checkout if the buyer's browser blocks the
 * embedded security pixel iframe (No ack for postMessage: pixelReady).
 */
function PayPalCheckoutInner({
  handleCreateOrder,
  handleDirectCheckout,
  handleApprove,
  handleCancel,
  handleError,
  isProcessing,
  onRetry,
  onSdkStatusChange,
  currency,
  formattedTotal,
}: InnerCheckoutProps) {
  const { loadingStatus, error: sdkError, isHydrated } = usePayPal();
  const [showSlowFallback, setShowSlowFallback] = useState(false);

  const isPending = loadingStatus === INSTANCE_LOADING_STATE.PENDING || !isHydrated;
  const isRejected = loadingStatus === INSTANCE_LOADING_STATE.REJECTED || sdkError !== null;

  useEffect(() => {
    onSdkStatusChange(isRejected);
  }, [isRejected, onSdkStatusChange]);

  // If the embedded SDK takes longer than 5s (e.g. privacy filter delaying pixelReady timeout),
  // surface a direct PayPal redirect button so the customer is not stuck waiting 20s.
  useEffect(() => {
    if (!isPending) {
      setShowSlowFallback(false);
      return;
    }
    const timer = setTimeout(() => setShowSlowFallback(true), 5000);
    return () => clearTimeout(timer);
  }, [isPending]);

  if (isPending) {
    return (
      <div className="space-y-2.5 w-full">
        <div className="w-full flex items-center justify-center p-3.5 rounded-xl border border-dashed border-zinc-200 bg-zinc-50/80 text-zinc-600 text-xs min-h-[46px] animate-pulse">
          <div className="flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
            <span>Connecting to PayPal Secure Checkout ({currency})...</span>
          </div>
        </div>
        {showSlowFallback && (
          <button
            type="button"
            disabled={isProcessing}
            onClick={handleDirectCheckout}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#FFC439] hover:bg-[#f2ba36] disabled:opacity-60 text-[#003087] font-bold text-xs sm:text-sm transition shadow-xs cursor-pointer"
          >
            {isProcessing ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Redirecting to PayPal...</span>
              </>
            ) : (
              <>
                <span>Continue to PayPal Checkout ({formattedTotal})</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        )}
      </div>
    );
  }

  if (isRejected) {
    const rawMsg =
      sdkError?.message ||
      "Embedded PayPal button could not initialize.";

    return (
      <div className="w-full space-y-2.5">
        <button
          type="button"
          disabled={isProcessing}
          onClick={handleDirectCheckout}
          className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-[#FFC439] hover:bg-[#f2ba36] disabled:opacity-60 text-[#003087] font-bold text-xs sm:text-sm transition shadow-sm cursor-pointer"
        >
          {isProcessing ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Opening PayPal Checkout...</span>
            </>
          ) : (
            <>
              <span>Pay {formattedTotal} with PayPal</span>
              <ExternalLink className="w-4 h-4" />
            </>
          )}
        </button>

        <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-zinc-500">
          <span className="truncate" title={rawMsg}>
            Direct PayPal Checkout active (embedded frame blocked)
          </span>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center gap-1 text-zinc-700 hover:text-zinc-950 font-semibold shrink-0 cursor-pointer underline underline-offset-2"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Retry Embedded</span>
          </button>
        </div>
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

function normalizePayPalEnvironment(raw: string | undefined): "production" | "sandbox" | null {
  const normalized = (raw || "").toLowerCase().trim();
  if (normalized === "production" || normalized === "live") return "production";
  if (normalized === "sandbox") return "sandbox";
  return null;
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

  const buildClientId = (process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID || "").trim();
  const buildEnvironment = normalizePayPalEnvironment(process.env.NEXT_PUBLIC_PAYPAL_ENVIRONMENT);

  const [runtimeConfig, setRuntimeConfig] = useState<{
    clientId: string;
    environment: "production" | "sandbox";
  } | null>(
    buildClientId && buildEnvironment
      ? { clientId: buildClientId, environment: buildEnvironment }
      : null
  );
  const [configError, setConfigError] = useState<string | null>(null);

  // If NEXT_PUBLIC_PAYPAL_ENVIRONMENT is not baked at build time (e.g. missing in Vercel env),
  // synchronize environment & clientId from server config before loading PayPal SDK v6.
  useEffect(() => {
    if (runtimeConfig) return;

    let cancelled = false;
    fetch("/api/payments/paypal/config", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        const resolvedClientId = (data?.clientId || buildClientId || "").trim();
        const resolvedEnv = normalizePayPalEnvironment(data?.environment) || "sandbox";
        if (!resolvedClientId) {
          setConfigError("PayPal Client ID is not configured.");
          return;
        }
        setRuntimeConfig({
          clientId: resolvedClientId,
          environment: resolvedEnv,
        });
      })
      .catch(() => {
        if (cancelled) return;
        if (buildClientId) {
          setRuntimeConfig({
            clientId: buildClientId,
            environment: buildEnvironment || "sandbox",
          });
        } else {
          setConfigError("Unable to load PayPal configuration.");
        }
      });

    return () => {
      cancelled = true;
    };
  }, [runtimeConfig, buildClientId, buildEnvironment]);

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

  const handleSdkStatusChange = useCallback((hasError: boolean) => {
    hasSdkErrorRef.current = hasError;
  }, []);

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
        window.location.reload();
        return;
      }
    }

    setRetryKey((prev) => prev + 1);
  }, []);

  const createServerPaypalOrder = useCallback(async (): Promise<{
    orderId: string;
    paypalOrderId: string;
    approveUrl?: string;
  }> => {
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
        orderId: data.orderId,
        paypalOrderId: data.paypalOrderId,
        approveUrl: data.approveUrl,
      };
    } catch (err: any) {
      console.error("PayPal order creation error:", err);
      setErr(err.message || "Failed to initiate PayPal checkout.");
      setIsProcessing(false);
      throw err;
    }
  }, []);

  const handleCreateOrder = useCallback(async (): Promise<{ orderId: string }> => {
    const result = await createServerPaypalOrder();
    return { orderId: result.paypalOrderId };
  }, [createServerPaypalOrder]);

  const handleDirectCheckout = useCallback(async () => {
    try {
      const result = await createServerPaypalOrder();
      if (!result.approveUrl) {
        const envPrefix = runtimeConfig?.environment === "production" ? "www" : "www.sandbox";
        window.location.assign(
          `https://${envPrefix}.paypal.com/checkoutnow?token=${encodeURIComponent(result.paypalOrderId)}`
        );
        return;
      }
      window.location.assign(result.approveUrl);
    } catch {
      // Error already surfaced via setErrorMessage in createServerPaypalOrder
    }
  }, [createServerPaypalOrder, runtimeConfig?.environment]);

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

  if (configError) {
    return (
      <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0 text-amber-600" />
        <span>{configError}</span>
      </div>
    );
  }

  const isSupportedCurrency = SUPPORTED_PAYPAL_CURRENCIES.includes(currency.toUpperCase());
  if (!isSupportedCurrency) {
    return (
      <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>Currency {currency} is not supported by PayPal. Please select a supported international currency.</span>
      </div>
    );
  }

  const formattedTotal = formatAmount(cartTotal);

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
            <span className="text-zinc-900 font-bold">{formattedTotal}</span>
          </div>
        </div>

        <p className="text-[11px] text-zinc-500 leading-relaxed">
          Pay securely using your PayPal balance, linked bank account, or debit/credit card. Downloads are unlocked immediately upon approval.
        </p>

        {/* PayPal SDK v6 Provider & Smart Button with automatic hosted checkout fallback */}
        <div className="pt-1 w-full min-h-[50px] relative">
          {!runtimeConfig ? (
            <div className="w-full flex items-center justify-center p-3.5 rounded-xl border border-dashed border-zinc-200 bg-zinc-50/80 text-zinc-600 text-xs min-h-[46px] animate-pulse">
              <div className="flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                <span>Preparing PayPal Checkout ({currency})...</span>
              </div>
            </div>
          ) : (
            <PayPalProvider
              key={`paypal-${runtimeConfig.clientId}-${runtimeConfig.environment}-${retryKey}`}
              clientId={runtimeConfig.clientId}
              environment={runtimeConfig.environment}
              components={PAYPAL_COMPONENTS}
              pageType="checkout"
            >
              <PayPalCheckoutInner
                handleCreateOrder={handleCreateOrder}
                handleDirectCheckout={handleDirectCheckout}
                handleApprove={handleApprove}
                handleCancel={handleCancel}
                handleError={handleError}
                isProcessing={isProcessing}
                onRetry={handleRetry}
                onSdkStatusChange={handleSdkStatusChange}
                currency={currency}
                formattedTotal={formattedTotal}
              />
            </PayPalProvider>
          )}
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
