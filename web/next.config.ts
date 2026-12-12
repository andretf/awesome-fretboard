import type { NextConfig } from "next";

// Fully client-side app exported as static files; the audio API is separate.
const nextConfig: NextConfig = {
  output: "export",
};

export default nextConfig;
