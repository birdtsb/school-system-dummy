import type { NextConfig } from 'next';

// GitHub Codespaces serves the app from an address like name-3000.app.github.dev, and its tunnel
// can present the browser's origin as localhost:3000. Form actions compare the two and refuse a
// mismatch, so every shape the tunnel can produce is listed here.
const forwardedHosts = ['localhost:3000', '127.0.0.1:3000', '*.app.github.dev', '**.github.dev'];
if (process.env.CODESPACE_NAME && process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN) {
  forwardedHosts.push(`${process.env.CODESPACE_NAME}-3000.${process.env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}`);
}

const config: NextConfig = {
  serverExternalPackages: ['@electric-sql/pglite'],
  devIndicators: false,
  allowedDevOrigins: forwardedHosts,
  experimental: {
    serverActions: { allowedOrigins: forwardedHosts },
  },
};

export default config;
