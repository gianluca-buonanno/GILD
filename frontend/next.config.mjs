/** @type {import('next').NextConfig} */
const nextConfig = {
  // Single-user local app: export a static SPA that FastAPI serves in run mode (no Node runtime).
  output: "export",
  reactStrictMode: true,
  // Static export can't use the Next image optimizer.
  images: { unoptimized: true },
  // Lint is run separately (tasks.ps1 lint => tsc); don't fail the build on it.
  eslint: { ignoreDuringBuilds: true },
};

export default nextConfig;
