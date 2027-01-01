/**
 * Security headers for every page.
 *
 * The app answered with none of them (no HSTS, no nosniff, no frame
 * protection) and announced "X-Powered-By: Next.js". X-Frame-Options leaves
 * out /embed/*: salons put the booking widget in an iframe on their own site.
 */
const { cspHeaders } = require('./csp')

const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:3001/api/v1'

const csp = cspHeaders({ apiUrl, dev: process.env.NODE_ENV !== 'production' })

const securityHeaders = [
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(self), geolocation=()' },
  ...csp.reporting,
]

/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  // next/image is not used anywhere: the optimizer (/_next/image) only added
  // a public endpoint that fetches and decodes images.
  images: {
    unoptimized: true,
  },
  env: {
    NEXT_PUBLIC_API_URL: apiUrl,
  },
  async headers() {
    return [
      { source: '/:path*', headers: securityHeaders },
      // The widget's policy comes from proxy.ts, with its frame-ancestors (see csp.js).
      { source: '/((?!embed/).*)', headers: [{ key: 'X-Frame-Options', value: 'SAMEORIGIN' }, csp.policy] },
    ]
  },
  // next dev would write an AGENTS.md into the repository.
  agentRules: false,
}

module.exports = nextConfig
