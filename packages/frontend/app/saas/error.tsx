"use client";

import { ErrorScreen } from "@/components/error-screen";

export default function ConsoleError({ error }: { error: Error & { digest?: string } }) {
  return <ErrorScreen error={error} home="/saas" />;
}
