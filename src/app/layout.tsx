/**
 * Purpose: Defines the shared document layout and application metadata.
 */

import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "API Testing Playground",
  description: "Send HTTP requests to the local sandbox and inspect the responses.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
