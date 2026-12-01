import type React from "react"
import type { Metadata } from "next"
import { Analytics } from "@vercel/analytics/next"
import { Suspense } from "react"
import { LanguageProvider } from "@/lib/i18n/language-context"
import "./globals.css"

export const metadata: Metadata = {
  title: "Детска Градина 202 - Където децата растат и се развиват",
  description: "Топла, подкрепяща среда, където децата растат, учат и откриват чрез образование, базирано на игра.",
  generator: "v0.app",
  icons: {
    icon: "/favicon.ico",
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="bg">
      <head>
        {/* Nunito is self-hosted (see globals.css) so builds don't depend on Google Fonts. */}
        <link rel="preload" href="/fonts/nunito-cyrillic-wght-normal.woff2" as="font" type="font/woff2" crossOrigin="anonymous" />
      </head>
      <body className="font-sans antialiased">
        <LanguageProvider>
          <Suspense fallback={null}>{children}</Suspense>
        </LanguageProvider>
        <Analytics />
      </body>
    </html>
  )
}
