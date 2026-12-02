/**
 * Purpose: Opens the API Testing Playground on the application's home page.
 */

import { Playground } from "@/features/playground/playground";

export default function Home() {
  if (process.env.NODE_ENV !== "development") {
    return <main className="mx-auto w-full max-w-3xl p-8">The API Testing Playground is available only in development.</main>;
  }
  return <Playground />;
}
