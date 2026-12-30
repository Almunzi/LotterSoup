"use client";
export default function SubscriberError({ retry }: { retry: () => void }) {
  return (
    <main className="subscriber-main shell dashboard-section">
      <h1>We couldn’t load this page</h1>
      <p role="alert">Please check your connection and try again.</p>
      <button className="button" onClick={retry}>
        Try again
      </button>
    </main>
  );
}
