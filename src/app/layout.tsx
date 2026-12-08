/**
 * Purpose: Defines the shared document layout and application metadata.
 */

import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { initializeTheme } from "@/features/playground/workspace-theme";
import "./globals.css";

export const metadata: Metadata = {
  title: "API Testing Studio",
  description: "Build requests, run API tests and inspect responses in a local sandbox.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" suppressHydrationWarning className={`${GeistSans.variable} ${GeistMono.variable} h-full antialiased`}>
      <head><script dangerouslySetInnerHTML={{ __html: initializeTheme }} /></head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
