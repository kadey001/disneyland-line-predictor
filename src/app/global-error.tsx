'use client'

import { useEffect } from 'react'
import './globals.css'

/**
 * Last resort: the root layout itself failed, so there is no header, theme
 * provider or font to rely on. Always the night palette (the default theme).
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        console.error('Unhandled layout error:', error)
    }, [error])

    return (
        <html lang="en" className="dark">
            <body>
                <title>Something went wrong · Line Magic</title>
                <main style={{ width: 'min(520px,100%)', margin: '0 auto', padding: '18vh 24px', textAlign: 'center' }}>
                    <h1 className="font-serif" style={{ fontSize: 34, lineHeight: 1.1, margin: '0 0 10px' }}>Line Magic didn’t load</h1>
                    <p style={{ margin: '0 0 22px', fontSize: 16, lineHeight: 1.6, color: 'var(--ink-2)' }}>
                        Something failed before the page could start. Trying again usually clears it.
                    </p>
                    <button type="button" className="lm-btn lm-btn-gold" onClick={reset}>Try again</button>
                </main>
            </body>
        </html>
    )
}
