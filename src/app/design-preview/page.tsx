/** Purpose: Opens the isolated interface prototype on the development server. */

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DesignStudio } from "@/features/design-preview/design-studio";
import { readScope } from "@/features/design-preview/demo-data";

export const metadata: Metadata = { title: "Design Preview · API Testing Studio", robots: { index: false, follow: false } };

export default async function DesignPreview({ searchParams }: PageProps<"/design-preview">) {
  if (process.env.NODE_ENV !== "development") notFound();
  const params = await searchParams;
  return <DesignStudio initialScope={readScope(new URLSearchParams(Object.entries(params).flatMap(([key, value]) => typeof value === "string" ? [[key, value]] : [])))} />;
}
