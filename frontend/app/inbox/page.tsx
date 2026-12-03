import { Suspense } from "react";

import { ReviewInbox } from "@/components/ReviewInbox";

export default function InboxPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#f6f7f9] text-sm text-slate-500">
          Loading Review Inbox…
        </div>
      }
    >
      <ReviewInbox />
    </Suspense>
  );
}
