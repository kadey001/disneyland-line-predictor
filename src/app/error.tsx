'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { Notice } from '@/components/bits'

export default function Error({
    error,
    reset,
}: {
    error: Error & { digest?: string }
    reset: () => void
}) {
    useEffect(() => {
        console.error('Unhandled page error:', error)
    }, [error])

    return (
        <section style={{ width: 'min(720px,100%)', margin: '0 auto', padding: 'clamp(40px,10vh,110px) clamp(16px,3vw,30px)' }}>
            <Notice
                headingLevel={1}
                title="This page didn’t load"
                action={
                    <>
                        <button type="button" className="lm-btn lm-btn-gold" onClick={reset}>Try again</button>
                        <Link href="/" className="lm-btn">Go home</Link>
                    </>
                }
            >
                Something failed while putting it together. Trying again usually clears it; your saved rides are safe.
                {process.env.NODE_ENV === 'development' && (
                    <pre style={{ marginTop: 14, padding: 12, borderRadius: 12, background: 'var(--card-2)', fontSize: 12, textAlign: 'left', whiteSpace: 'pre-wrap', color: 'var(--ink-3)' }}>{error.message}</pre>
                )}
            </Notice>
        </section>
    )
}
