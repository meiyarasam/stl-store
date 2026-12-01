"use client";

import React from "react";
import dynamic from "next/dynamic";
import { useStore } from "@/context/StoreContext";

const CartDrawer = dynamic(
  () => import("@/components/cart/CartDrawer").then((mod) => mod.CartDrawer),
  { ssr: false }
);

export function CartDrawerHost() {
  const { isCartOpen } = useStore();
  if (!isCartOpen) return null;
  return <CartDrawer />;
}
