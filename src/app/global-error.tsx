'use client';

// Rendered when the root layout itself fails, so it must supply <html> and <body>
// and cannot rely on globals.css or providers.
export default function GlobalError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: '#000', color: '#fff', fontFamily: 'system-ui, sans-serif' }}>
        <div style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 24, textAlign: 'center' }}>
          <h1 style={{ fontSize: 20, fontWeight: 900, margin: 0 }}>Something went wrong</h1>
          <p style={{ fontSize: 14, color: '#AAAAAA', margin: 0 }}>The app failed to load. Please try again.</p>
          <button onClick={reset} style={{ padding: '10px 20px', borderRadius: 999, border: 0, background: '#E63946', color: '#fff', fontWeight: 700, fontSize: 14 }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
