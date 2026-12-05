"use client";

import React, { useRef, useState, useCallback, useEffect } from "react";
import {
  PayPalProvider,
  PayPalOneTimePaymentButton,
  usePayPal,
  INSTANCE_LOADING_STATE,
} from "@paypal/react-paypal-js/sdk-v6";
import { ShieldCheck, AlertCircle, Loader2, ExternalLink } from "lucide-react";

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

interface ExpressPopupFallbackButtonProps {
  onClick: () => void;
  isProcessing: boolean;
  popupBlockedMessage: string | null;
}

function ExpressPopupFallbackButton({
  onClick,
  isProcessing,
  popupBlockedMessage,
}: ExpressPopupFallbackButtonProps) {
  return (
    <div className="space-y-2.5 pt-0.5">
      <div className="relative flex items-center">
        <div className="flex-grow border-t border-zinc-200" />
        <span className="shrink mx-2.5 text-[10px] uppercase tracking-wider font-semibold text-zinc-400">
          or quick popup checkout
        </span>
        <div className="flex-grow border-t border-zinc-200" />
      </div>

      <button
        type="button"
        data-testid="express-popup-paypal-button"
        disabled={isProcessing}
        onClick={onClick}
        className="w-full min-h-[46px] flex items-center justify-center gap-2 py-3 px-4 rounded-lg bg-[#0070ba] hover:bg-[#005ea6] disabled:opacity-60 text-white font-bold text-xs sm:text-sm transition shadow-sm cursor-pointer"
      >
        {isProcessing ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Opening PayPal Express Popup...</span>
          </>
        ) : (
          <span>Pay with PayPal (Express Popup)</span>
        )}
      </button>

      {popupBlockedMessage && (
        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
          <span>{popupBlockedMessage}</span>
        </div>
      )}
    </div>
  );
}

interface EmbeddedPayPalProps {
  handleCreateOrder: () => Promise<{ orderId: string }>;
  handleApprove: (data: { orderId: string }) => Promise<void>;
  handleCancel: () => void;
  handleError: (err: any) => void;
  handleExpressPopupFallback: () => void;
  isEmbeddedProcessing: boolean;
  isExpressPopupActive: boolean;
  popupBlockedMessage: string | null;
}

/**
 * Embedded PayPal SDK v6 Express Popup section.
 * Always renders an Express Popup option: uses the official SDK v6 button once
 * initialized, and falls back to the genuine server-backed PayPal Express Popup
 * flow whenever the SDK is still initializing or blocked by browser privacy rules
 * (e.g., No ack for postMessage: pixelReady in normal browsing).
 */
function EmbeddedPayPalSection({
  handleCreateOrder,
  handleApprove,
  handleCancel,
  handleError,
  handleExpressPopupFallback,
  isEmbeddedProcessing,
  isExpressPopupActive,
  popupBlockedMessage,
}: EmbeddedPayPalProps) {
  const { loadingStatus, error: sdkError, isHydrated } = usePayPal();

  const isPending = loadingStatus === INSTANCE_LOADING_STATE.PENDING || !isHydrated;
  const isRejected = loadingStatus === INSTANCE_LOADING_STATE.REJECTED || sdkError !== null;
  const isReady = loadingStatus === INSTANCE_LOADING_STATE.RESOLVED && isHydrated && !sdkError;

  useEffect(() => {
    if (isRejected && sdkError?.message) {
      console.warn(
        "[PayPal SDK v6] Embedded SDK blocked or unavailable; using Express Popup window fallback:",
        sdkError.message
      );
    }
  }, [isRejected, sdkError?.message]);

  if (!isReady || isPending || isRejected || isExpressPopupActive) {
    return (
      <ExpressPopupFallbackButton
        onClick={handleExpressPopupFallback}
        isProcessing={isEmbeddedProcessing}
        popupBlockedMessage={popupBlockedMessage}
      />
    );
  }

  return (
    <div className="space-y-2.5 pt-0.5">
      <div className="relative flex items-center">
        <div className="flex-grow border-t border-zinc-200" />
        <span className="shrink mx-2.5 text-[10px] uppercase tracking-wider font-semibold text-zinc-400">
          or quick popup checkout
        </span>
        <div className="flex-grow border-t border-zinc-200" />
      </div>

      <div className="w-full min-h-[46px] relative" data-testid="express-popup-paypal-sdk">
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

      {popupBlockedMessage && (
        <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-[11px] flex items-start gap-2">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-700" />
          <span>{popupBlockedMessage}</span>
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
  const [isExpressPopupActive, setIsExpressPopupActive] = useState(false);
  const [isHostedRedirecting, setIsHostedRedirecting] = useState(false);
  const [popupBlockedMessage, setPopupBlockedMessage] = useState<string | null>(null);
  const [isConfigured, setIsConfigured] = useState(true);
  const [internalOrderId, setInternalOrderId] = useState<string | null>(null);
  const orderIdRef = useRef<string | null>(null);
  const paypalToInternalOrderRef = useRef<Map<string, string>>(new Map());
  const createInFlightRef = useRef<Promise<{
    orderId: string;
    paypalOrderId: string;
    approveUrl?: string;
  }> | null>(null);
  const popupPollRef = useRef<number | null>(null);
  const popupWindowRef = useRef<Window | null>(null);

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

  const clearPopupMonitor = useCallback(() => {
    if (popupPollRef.current !== null) {
      window.clearInterval(popupPollRef.current);
      popupPollRef.current = null;
    }
  }, []);

  useEffect(() => {
    const handlePageShow = (ev: PageTransitionEvent) => {
      if (ev.persisted) {
        setIsHostedRedirecting(false);
        setIsEmbeddedProcessing(false);
        setIsExpressPopupActive(false);
      }
    };
    window.addEventListener("pageshow", handlePageShow);
    return () => {
      window.removeEventListener("pageshow", handlePageShow);
      clearPopupMonitor();
    };
  }, [clearPopupMonitor]);

  // Synchronize embedded SDK environment & clientId from server config when NEXT_PUBLIC_PAYPAL_ENVIRONMENT
  // is missing at build time. Both "Continue with PayPal" and Express Popup fallback work independently.
  useEffect(() => {
    if (runtimeConfig) return;

    let cancelled = false;
    fetch("/api/payments/paypal/config", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.configured === false) {
          setIsConfigured(false);
          setSdkConfigUnavailable(true);
          return;
        }
        const resolvedClientId = (data?.clientId || buildClientId || "").trim();
        const resolvedEnv = normalizePayPalEnvironment(data?.environment) || "sandbox";
        if (!resolvedClientId) {
          setSdkConfigUnavailable(true);
          return;
        }
        setIsConfigured(true);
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

  const createServerPaypalOrder = useCallback(async (mode: "embedded" | "hosted"): Promise<{
    orderId: string;
    paypalOrderId: string;
    approveUrl?: string;
  }> => {
    if (createInFlightRef.current) {
      return createInFlightRef.current;
    }

    const run = (async () => {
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

      const cartFingerprint = `${activeCurrency.toUpperCase()}:${items
        .map((i) => `${i.product.id}x${i.quantity}`)
        .sort()
        .join(",")}`;

      let pendingInternalOrderId: string | undefined;
      try {
        const cached = sessionStorage.getItem("tpf_paypal_pending_order");
        if (cached) {
          const parsed = JSON.parse(cached);
          if (parsed?.fingerprint === cartFingerprint && parsed?.orderId) {
            pendingInternalOrderId = parsed.orderId;
          }
        }
      } catch {}

      try {
        const requestBody = pendingInternalOrderId
          ? { orderId: pendingInternalOrderId }
          : {
              customerName: trimmedName,
              customerEmail: trimmedEmail,
              customerPhone: tel?.trim() || undefined,
              customerCountry: countryCode,
              currency: activeCurrency,
              items: items.map((i) => ({
                productId: i.product.id,
                quantity: i.quantity,
              })),
            };

        let res = await fetch("/api/payments/paypal/create", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(requestBody),
        });
        let data = await res.json();

        // If cached pending order was rejected (stale/paid/different status), create a fresh pending order once
        if (pendingInternalOrderId && (!res.ok || !data.success)) {
          try {
            sessionStorage.removeItem("tpf_paypal_pending_order");
          } catch {}
          if (data?.redirectUrl) {
            window.location.replace(data.redirectUrl);
            throw new Error(data.error || "Order has already been paid");
          }
          res = await fetch("/api/payments/paypal/create", {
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
          data = await res.json();
        }

        if (!res.ok || !data.success || !data.paypalOrderId) {
          throw new Error(data.error || "Failed to create PayPal order");
        }

        setInternalOrderId(data.orderId);
        orderIdRef.current = data.orderId;
        paypalToInternalOrderRef.current.set(data.paypalOrderId, data.orderId);

        try {
          sessionStorage.setItem(
            "tpf_paypal_pending_order",
            JSON.stringify({
              orderId: data.orderId,
              paypalOrderId: data.paypalOrderId,
              fingerprint: cartFingerprint,
            })
          );
        } catch {}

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
      } finally {
        createInFlightRef.current = null;
      }
    })();

    createInFlightRef.current = run;
    return run;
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

    const targetOrderId =
      paypalToInternalOrderRef.current.get(data.orderId) ||
      orderIdRef.current ||
      internalOrderId;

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
        sessionStorage.removeItem("tpf_paypal_pending_order");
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
    setIsExpressPopupActive(false);
    setIsEmbeddedProcessing(false);
  }, []);

  const handleError = useCallback((err: any) => {
    console.error("PayPal component error:", err);
    const msg = String(err?.message || "");
    const lower = msg.toLowerCase();
    if (lower.includes("popup") || lower.includes("blocked") || lower.includes("window")) {
      setPopupBlockedMessage(
        'Popup opening was blocked by your browser. Use "Continue with PayPal" above to complete your payment directly.'
      );
    } else if (msg && !lower.includes("closed")) {
      latestPropsRef.current.setErrorMessage(msg);
    }
    setIsExpressPopupActive(false);
    setIsEmbeddedProcessing(false);
  }, []);

  const handleExpressPopupFallback = useCallback(async () => {
    const {
      fullName: name,
      email: mail,
      cart: items,
      clearCart: onClearCart,
      setErrorMessage: setErr,
      setIsVerifyingPayment: setVerifying,
    } = latestPropsRef.current;

    setErr(null);
    setPopupBlockedMessage(null);

    if (!name.trim() || !mail.trim()) {
      setErr("Please enter your name and email address before proceeding with PayPal.");
      return;
    }

    if (items.length === 0) {
      setErr("Your cart is empty.");
      return;
    }

    // Open popup synchronously on click so browser popup blockers allow user-initiated windows
    const popup = window.open(
      "",
      "tpf_paypal_express_checkout",
      "popup=yes,width=500,height=680,resizable=yes,scrollbars=yes"
    );

    if (!popup || popup.closed || typeof popup.closed === "undefined") {
      setPopupBlockedMessage(
        'Your browser blocked the Express Popup window. Click "Continue with PayPal" above to complete checkout directly.'
      );
      return;
    }

    popupWindowRef.current = popup;
    setIsExpressPopupActive(true);
    clearPopupMonitor();

    try {
      popup.document.title = "Connecting to PayPal – The Print Factory";
      popup.document.body.innerHTML =
        '<div style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:90vh;color:#18181b;font-size:14px;">Connecting securely to PayPal...</div>';
    } catch {}

    try {
      const result = await createServerPaypalOrder("embedded");
      if (!result.approveUrl) {
        throw new Error("PayPal approval URL was not returned by the server.");
      }

      if (popup.closed) {
        setIsExpressPopupActive(false);
        setIsEmbeddedProcessing(false);
        return;
      }

      popup.location.replace(result.approveUrl);

      popupPollRef.current = window.setInterval(() => {
        const win = popupWindowRef.current;
        if (!win) {
          clearPopupMonitor();
          setIsExpressPopupActive(false);
          setIsEmbeddedProcessing(false);
          return;
        }

        try {
          if (win.closed) {
            clearPopupMonitor();
            popupWindowRef.current = null;
            setIsExpressPopupActive(false);
            setIsEmbeddedProcessing(false);
            return;
          }

          // Cross-origin access throws SecurityError while on paypal.com; succeeds once returned to this site
          const popupHref = win.location.href;
          const popupPath = win.location.pathname;
          const popupSearch = win.location.search;

          if (popupPath.startsWith("/payment/success")) {
            clearPopupMonitor();
            try {
              win.close();
            } catch {}
            popupWindowRef.current = null;
            try {
              sessionStorage.removeItem("tpf_checkout_draft");
              sessionStorage.removeItem("tpf_paypal_pending_order");
            } catch {}
            onClearCart();
            setVerifying(true);
            window.location.replace(popupHref);
          } else if (popupPath.startsWith("/checkout") && popupSearch.includes("canceled=true")) {
            clearPopupMonitor();
            try {
              win.close();
            } catch {}
            popupWindowRef.current = null;
            setIsExpressPopupActive(false);
            setIsEmbeddedProcessing(false);
            setErr("PayPal payment was canceled. Your order details and cart are still preserved below.");
          }
        } catch {
          // Expected while buyer is interacting on PayPal domain
        }
      }, 500);
    } catch (err: any) {
      clearPopupMonitor();
      try {
        if (!popup.closed) popup.close();
      } catch {}
      popupWindowRef.current = null;
      setIsExpressPopupActive(false);
      setIsEmbeddedProcessing(false);
      if (err?.message) {
        setErr(err.message);
      }
    }
  }, [clearPopupMonitor, createServerPaypalOrder]);

  const isSupportedCurrency = SUPPORTED_PAYPAL_CURRENCIES.includes(currency.toUpperCase());
  if (!isSupportedCurrency) {
    return (
      <div className="p-4 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>Currency {currency} is not supported by PayPal. Please select a supported international currency.</span>
      </div>
    );
  }

  if (!isConfigured) {
    return (
      <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs flex items-center gap-2">
        <AlertCircle className="w-4 h-4 shrink-0" />
        <span>PayPal is not currently configured for this environment.</span>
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

        {/* Option 1: Hosted PayPal Checkout redirect flow */}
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

        {/* Option 2: Express Popup Checkout (SDK v6 when available, Express Popup window fallback otherwise) */}
        {!sdkConfigUnavailable && runtimeConfig ? (
          <PayPalProvider
            key={`paypal-${runtimeConfig.clientId}-${runtimeConfig.environment}`}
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
              handleExpressPopupFallback={handleExpressPopupFallback}
              isEmbeddedProcessing={isEmbeddedProcessing}
              isExpressPopupActive={isExpressPopupActive}
              popupBlockedMessage={popupBlockedMessage}
            />
          </PayPalProvider>
        ) : (
          <ExpressPopupFallbackButton
            onClick={handleExpressPopupFallback}
            isProcessing={isEmbeddedProcessing}
            popupBlockedMessage={popupBlockedMessage}
          />
        )}

        <div className="flex items-center justify-center gap-1.5 pt-0.5 text-[10px] text-zinc-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>Encrypted 256-bit PayPal Transaction · Buyer Protection</span>
        </div>
      </div>
    </div>
  );
}

export default PayPalButtonContainer;
