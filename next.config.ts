import type { NextConfig } from "next";

// An opt-in disposable build directory lets the HTTP suite run alongside a
// developer server. Normal development and production configuration is unchanged.
const testId = process.env.RETINAGRADE_AUTH_HTTP_ID;
const testDist = process.env.NODE_ENV === "development" && testId && /^[a-f0-9-]{36}$/.test(testId) ? `.next/auth-http-${testId}` : undefined;

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  ...(testDist ? { distDir: testDist, typescript: { tsconfigPath: `${testDist}.tsconfig.json` } } : {}),
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
