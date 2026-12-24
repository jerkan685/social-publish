/** @type {import('next').NextConfig} */
const nextConfig = {
  // Keep standard local QA compatible with next start; the Docker build uses a minimal traced server.
  ...(process.env.SOCIAL_DOCKER_STANDALONE === '1' ? {output: 'standalone'} : {}),
  // This app uses browser-local video preview and vector icons, not next/image.
  // Disable the unused optimization endpoint, keeping its server-side attack surface closed.
  images: {unoptimized: true, dangerouslyAllowSVG: false, remotePatterns: []},
  devIndicators: false,
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    // Local prototype: anti-framing and resource restrictions without breaking
    // Next's inline hydration scripts. A nonce-based script CSP and HSTS are
    // deployment/authentication gates, not claims of the current local demo.
    const connect = process.env.NODE_ENV === 'development' ? "connect-src 'self' ws: wss:" : "connect-src 'self'";
    const csp = ["frame-ancestors 'none'","frame-src 'none'","object-src 'none'","base-uri 'self'","form-action 'self'","img-src 'self' data: blob:","media-src 'self' blob:",connect].join('; ');
    return [{source:'/:path*',headers:[
      {key:'X-Frame-Options',value:'DENY'},
      {key:'X-Content-Type-Options',value:'nosniff'},
      {key:'Referrer-Policy',value:'no-referrer'},
      {key:'Permissions-Policy',value:'camera=(), microphone=(), geolocation=()'},
      {key:'X-DNS-Prefetch-Control',value:'off'},
      {key:'Content-Security-Policy',value:csp},
    ]}];
  },
};
export default nextConfig;
