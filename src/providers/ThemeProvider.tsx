"use client"

import { ThemeProvider as NextThemesProvider, useTheme as useNextTheme } from "next-themes"
import { usePathname } from "next/navigation"
import { useEffect, type ReactNode } from "react"

interface ThemeProviderProps {
    children: ReactNode
}

/** Top of the sky in each palette (--sky-1), for the browser's own toolbar. */
const TOOLBAR_COLOR = { dark: "#13112e", light: "#a9daff" }

/**
 * The page metadata can only pick a toolbar color from the OS setting, but the
 * theme here is the visitor's own choice. Keep the two in step.
 */
function ToolbarColor() {
    const { resolvedTheme } = useNextTheme()
    const pathname = usePathname()
    useEffect(() => {
        const color = resolvedTheme === "light" ? TOOLBAR_COLOR.light : TOOLBAR_COLOR.dark
        document.querySelectorAll('meta[name="theme-color"]').forEach((m) => m.setAttribute("content", color))
    }, [resolvedTheme, pathname])
    return null
}

export function ThemeProvider({ children }: ThemeProviderProps) {
    return (
        <NextThemesProvider
            attribute="class"
            defaultTheme="dark"
            enableSystem={false}
            disableTransitionOnChange
        >
            <ToolbarColor />
            {children}
        </NextThemesProvider>
    )
}

// Re-export useTheme hook from next-themes for convenience
export { useTheme } from "next-themes"

// Keep the default export for backward compatibility
export default ThemeProvider
