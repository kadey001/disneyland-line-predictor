import Link from 'next/link'
import { Notice } from '@/components/bits'

export default function NotFound() {
    return (
        <section style={{ width: 'min(720px,100%)', margin: '0 auto', padding: 'clamp(40px,10vh,110px) clamp(16px,3vw,30px)' }}>
            <Notice
                title="This page wandered off"
                action={
                    <>
                        <Link href="/wait-times" className="lm-btn lm-btn-gold">See wait times</Link>
                        <Link href="/" className="lm-btn">Go home</Link>
                    </>
                }
            >
                The page you&apos;re looking for doesn&apos;t exist — it may have moved, or the link may be mistyped.
            </Notice>
        </section>
    )
}
