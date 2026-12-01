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
const MAX_SDK_RETRIES = 1;
const RETRY_STORAGE_KEY = "tpf_paypal_retry_count";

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

interface EmbeddedPayPalProps {
  handleCreateOrder: () => Promise<{ orderId: string }>;
  handleApprove: (data: { orderId: string }) => Promise<void>;
  handleCancel: () => void;
  handleError: (err: any) => void;
  isEmbeddedProcessing: boolean;
  retryCount: number;
  onRetry: () => void;
  currency: string;
}

type ErrorCategory = "Browser" | "Network" | "Configuration";

function classifyPayPalError(message: string): {
  category: ErrorCategory;
  note: string;
} {
  const lower = message.toLowerCase();

  if (
    lower.includes("pixelready") ||
    lower.includes("postmessage") ||
    lower.includes("contentwindow") ||
    lower.includes("storage") ||
    lower.includes("cookie")
  ) {
    return {
      category: "Browser",
      note: "Embedded PayPal button was blocked by browser privacy/iframe rules. Use \"Continue with PayPal\" below to pay securely.",
    };
  }

  if (
    lower.includes("clientid") ||
    lower.includes("clienttoken") ||
    lower.includes("environment") ||
    lower.includes("invalid") ||
    lower.includes("unrecognized") ||
    lower.includes("missing")
  ) {
    return {
      category: "Configuration",
      note: "Embedded PayPal SDK configuration is unavailable. Use \"Continue with PayPal\" below to pay securely.",
    };
  }

  return {
    category: "Network",
    note: "Embedded PayPal button timed out loading. Use \"Continue with PayPal\" below to complete your payment.",
  };
}

function getStoredRetryCount(): number {
  if (typeof window === "undefined") return 0;
  try {
    const raw = sessionStorage.getItem(RETRY_STORAGE_KEY);
    const parsed = Number.parseInt(raw || "0", 10);
    return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
  } catch {
    return 0;
  }
}

function setStoredRetryCount(count: number) {
  if (typeof window === "undefined") return;
  try {
    if (count <= 0) {
      sessionStorage.removeItem(RETRY_STORAGE_KEY);
    } else {
      sessionStorage.setItem(RETRY_STORAGE_KEY, String(count));
    }
  } catch {}
}

/**
 * Embedded SDK v6 button observer inside PayPalProvider.
 * Displays official embedded button on success, or a concise warning on failure
 * while leaving the independent hosted "Continue with PayPal" button completely usable.
 */
function EmbeddedPayPalSection({
  handleCreateOrder,
  handleApprove,
  handleCancel,
  handleError,
  isEmbeddedProcessing,
  retryCount,
  onRetry,
  currency,
}: EmbeddedPayPalProps) {
  const { loadingStatus, error: sdkError, isHydrated } = usePayPal();

  const isPending = loadingStatus === INSTANCE_LOADING_STATE.PENDING || !isHydrated;
  const isResolved = loadingStatus === INSTANCE_LOADING_STATE.RESOLVED && isHydrated && !sdkError;
  const isRejected = loadingStatus === INSTANCE_LOADING_STATE.REJECTED || sdkError !== null;

  useEffect(() => {
    if (isResolved) {
      setStoredRetryCount(0);
    }
  }, [isResolved]);

  if (isPending) {
    return (
      <div className="w-full flex items-center justify-center p-3 rounded-lg border border-dashed border-zinc-200 bg-zinc-50/70 text-zinc-500 text-xs min-h-[44px]">
        <div className="flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
          <span>Loading embedded PayPal button ({currency})...</span>
        </div>
      </div>
    );
  }

  if (isRejected) {
    const actualError =
      sdkError?.message ||
      "Failed to initialize embedded PayPal SDK component.";
    const { category, note } = classifyPayPalError(actualError);
    const retriesExhausted = retryCount >= MAX_SDK_RETRIES;

    return (
      <div className="w-full p-3 rounded-lg border border-amber-200 bg-amber-50/80 text-amber-900 text-xs space-y-1.5">
        <div className="flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
          <div className="flex-1 space-y-1 min-w-0">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-semibold text-amber-950">
                Embedded PayPal Unavailable ({category})
              </span>
              {!retriesExhausted && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-900 hover:text-amber-950 underline underline-offset-2 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>Retry</span>
                </button>
              )}
            </div>
            <p className="text-[11px] font-mono text-amber-800 break-words">
              {actualError}
            </p>
            <p className="text-[11px] text-amber-900/90 leading-snug">
              {note}
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-h-[46px] relative">
      <PayPalOneTimePaymentButton
        type="pay"
        disabled={isEmbeddedProcessing}
        createOrder={handleCreateOrder}
        onApprove={handleApprove}
        onCancel={handleCancel}
        onError={handleError}
      />
      {isEmbeddedProcessing && (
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
  const [isEmbeddedProcessing, setIsEmbeddedProcessing] = useState(false);
  const [isHostedRedirecting, setIsHostedRedirecting] = useState(false);
  const [internalOrderId, setInternalOrderId] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);
  const [retryCount, setRetryCount] = useState<number>(() => getStoredRetryCount());
  const orderIdRef = useRef<string | null>(null);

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
  const [sdkConfigUnavailable, setSdkConfigUnavailable] = useState(false);

  // Synchronize embedded SDK environment & clientId from server config when NEXT_PUBLIC_PAYPAL_ENVIRONMENT
  // is missing at build time. The independent hosted checkout button does not wait on this.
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
          setSdkConfigUnavailable(true);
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
          setSdkConfigUnavailable(true);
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

  const handleRetry = useCallback(() => {
    const currentCount = Math.max(retryCount, getStoredRetryCount());
    if (currentCount >= MAX_SDK_RETRIES) {
      return;
    }

    const nextCount = currentCount + 1;
    setStoredRetryCount(nextCount);
    setRetryCount(nextCount);
    latestPropsRef.current.setErrorMessage(null);

    const hasLoadedCoreScript =
      typeof window !== "undefined" && Boolean((window as any).paypal);

    if (!hasLoadedCoreScript) {
      setRetryKey((prev) => prev + 1);
      return;
    }

    if (typeof window !== "undefined") {
      window.location.reload();
    }
  }, [retryCount]);

  const createServerPaypalOrder = useCallback(async (mode: "embedded" | "hosted"): Promise<{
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

    if (mode === "embedded") {
      setIsEmbeddedProcessing(true);
    } else {
      setIsHostedRedirecting(true);
    }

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
      if (mode === "embedded") {
        setIsEmbeddedProcessing(false);
      } else {
        setIsHostedRedirecting(false);
      }
      throw err;
    }
  }, []);

  const handleCreateOrder = useCallback(async (): Promise<{ orderId: string }> => {
    const result = await createServerPaypalOrder("embedded");
    return { orderId: result.paypalOrderId };
  }, [createServerPaypalOrder]);

  const handleContinueWithPayPal = useCallback(async () => {
    try {
      const result = await createServerPaypalOrder("hosted");
      if (!result.approveUrl) {
        throw new Error("PayPal approval URL was not returned by the server.");
      }
      window.location.assign(result.approveUrl);
    } catch (err: any) {
      setIsHostedRedirecting(false);
      if (err?.message) {
        latestPropsRef.current.setErrorMessage(err.message);
      }
    }
  }, [createServerPaypalOrder]);

  const handleApprove = useCallback(async (data: { orderId: string }) => {
    const {
      clearCart: onClearCart,
      setErrorMessage: setErr,
      setIsVerifyingPayment: setVerifying,
    } = latestPropsRef.current;

    setVerifying(true);
    setIsEmbeddedProcessing(true);
    setErr(null);

    const targetOrderId = orderIdRef.current || internalOrderId;

    if (!targetOrderId) {
      setErr("Order reference was lost. Please check your account or contact support.");
      setVerifying(false);
      setIsEmbeddedProcessing(false);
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

      try {
        sessionStorage.removeItem("tpf_checkout_draft");
      } catch {}
      onClearCart();
      window.location.replace(captureData.redirectUrl);
    } catch (err: any) {
      console.error("PayPal capture error:", err);
      setErr(err.message || "Payment verification failed. Please try again or contact support.");
      setVerifying(false);
      setIsEmbeddedProcessing(false);
    }
  }, [internalOrderId]);

  const handleCancel = useCallback(() => {
    setIsEmbeddedProcessing(false);
  }, []);

  const handleError = useCallback((err: any) => {
    console.error("PayPal component error:", err);
    if (err?.message && !err.message.includes("closed")) {
      latestPropsRef.current.setErrorMessage(err.message);
    }
    setIsEmbeddedProcessing(false);
  }, []);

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
      <div className="p-3.5 sm:p-4 rounded-xl border border-zinc-200 bg-white shadow-xs space-y-3.5">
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

        {/* Embedded PayPal SDK v6 Express Checkout (does not block hosted checkout below) */}
        <div className="w-full relative">
          {sdkConfigUnavailable ? (
            <div className="p-3 rounded-lg border border-amber-200 bg-amber-50/80 text-amber-900 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-amber-700" />
              <span>Embedded PayPal button configuration unavailable. Use &quot;Continue with PayPal&quot; below.</span>
            </div>
          ) : !runtimeConfig ? (
            <div className="w-full flex items-center justify-center p-3 rounded-lg border border-dashed border-zinc-200 bg-zinc-50/70 text-zinc-500 text-xs min-h-[44px]">
              <div className="flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500" />
                <span>Initializing PayPal SDK ({currency})...</span>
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
              <EmbeddedPayPalSection
                handleCreateOrder={handleCreateOrder}
                handleApprove={handleApprove}
                handleCancel={handleCancel}
                handleError={handleError}
                isEmbeddedProcessing={isEmbeddedProcessing}
                retryCount={retryCount}
                onRetry={handleRetry}
                currency={currency}
              />
            </PayPalProvider>
          )}
        </div>

        <div className="relative flex items-center py-0.5">
          <div className="flex-grow border-t border-zinc-200" />
          <span className="shrink mx-2.5 text-[10px] uppercase tracking-wider font-semibold text-zinc-400">
            or hosted PayPal checkout
          </span>
          <div className="flex-grow border-t border-zinc-200" />
        </div>

        {/* Independent Hosted PayPal Checkout: Always visible & usable even if SDK v6 / pixelReady fails */}
        <button
          type="button"
          data-testid="hosted-paypal-button"
          disabled={isHostedRedirecting}
          onClick={handleContinueWithPayPal}
          className="w-full min-h-[46px] flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-[#FFC439] hover:bg-[#f2ba36] disabled:opacity-60 text-[#003087] font-bold text-xs sm:text-sm transition shadow-sm cursor-pointer"
        >
          {isHostedRedirecting ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Redirecting to PayPal...</span>
            </>
          ) : (
            <>
              <span>Continue with PayPal</span>
              <ExternalLink className="w-4 h-4" />
            </>
          )}
        </button>

        <div className="flex items-center justify-center gap-1.5 pt-0.5 text-[10px] text-zinc-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>Encrypted 256-bit PayPal Transaction · Buyer Protection</span>
        </div>
      </div>
    </div>
  );
}

export default PayPalButtonContainer;
