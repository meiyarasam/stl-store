import type { Metadata, Viewport } from "next";
import { Montserrat } from "next/font/google";

import { AnalyticsWrapper } from "./analytics";

import "./globals.css";

import { AuthProvider } from "@/components/providers/AuthProvider";
import { StoreProvider } from "@/context/StoreContext";
import { Header } from "@/components/layout/Header";
import { Footer } from "@/components/layout/Footer";
import { CartDrawerHost } from "@/components/cart/CartDrawerHost";

const montserrat = Montserrat({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700", "800", "900"],
  variable: "--font-montserrat",
  display: "swap",
});

// Viewport configuration
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
};

// Website metadata
export const metadata: Metadata = {
  title: {
    default: "The Print Factory – International Digital 3D Printing Marketplace",
    template: "%s | The Print Factory",
  },

  description:
    "BUY. PRINT. RELAX. Discover premium 3D printable designs, print-in-place mechanisms, and collectible miniatures. Instant secure digital download.",

  keywords: [
    "The Print Factory",
    "3D printing STL files",
    "3D print designs",
    "Digital marketplace",
    "Print in place",
    "3D models",
    "Resin 3D printing",
    "FDM 3D printing",
  ],

  authors: [{ name: "The Print Factory" }],

  icons: {
    icon: "/images/logo.png",
    shortcut: "/images/logo.png",
    apple: "/images/logo.png",
  },
};

// Root Layout
export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={montserrat.variable}>
      <body className="font-sans min-h-screen flex flex-col bg-white text-zinc-900 antialiased selection:bg-zinc-950 selection:text-white">
        <AuthProvider>
          <StoreProvider>
            <Header />

            <main className="flex-1">{children}</main>

            <CartDrawerHost />

            <Footer />
          </StoreProvider>
        </AuthProvider>

        {/* Vercel Website Analytics (Excluding Admin Traffic) */}
        <AnalyticsWrapper />
      </body>
    </html>
  );
}