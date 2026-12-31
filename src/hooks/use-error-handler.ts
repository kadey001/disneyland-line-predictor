'use client'

import { useEffect } from 'react'

/**
 * Last-resort logging for promise rejections nobody handled, with the page they
 * happened on. (The browser already reports uncaught exceptions itself.)
 */
export function useErrorHandler() {
    useEffect(() => {
        const onRejection = (event: PromiseRejectionEvent) => {
            console.error(`Unhandled promise rejection on ${window.location.pathname}:`, event.reason)
        }
        window.addEventListener('unhandledrejection', onRejection)
        return () => window.removeEventListener('unhandledrejection', onRejection)
    }, [])
}
