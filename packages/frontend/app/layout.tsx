import type { Metadata } from 'next'
import { Inter } from 'next/font/google'
import './globals.css'
import { Toaster } from '@/components/ui/toaster'
import { Providers } from './providers'
import { translatorFor } from '@/lib/translate'

const inter = Inter({ subsets: ['latin'] })

// In Spanish, like the app: every page without its own title (the widget,
// the legal pages, errors) showed the English one.
const t = translatorFor('es')
export const metadata: Metadata = {
  title: t('rootMeta.title'),
  description: t('rootMeta.description'),
  keywords: t('rootMeta.keywords'),
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="es">
      <body className={inter.className}>
        <Providers>
          <div className="min-h-screen bg-background">
            {children}
            <Toaster />
          </div>
        </Providers>
      </body>
    </html>
  )
}