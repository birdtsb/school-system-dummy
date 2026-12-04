import type { NextConfig } from 'next';

// GitHub Codespaces serves the app from an address like name-3000.app.github.dev.
// Both settings below let the dev server and the form actions accept requests from it.
const codespaces = ['*.app.github.dev'];

const config: NextConfig = {
  serverExternalPackages: ['@electric-sql/pglite'],
  devIndicators: false,
  allowedDevOrigins: codespaces,
  experimental: {
    serverActions: { allowedOrigins: codespaces },
  },
};

export default config;
